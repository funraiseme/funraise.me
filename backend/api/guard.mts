import { traced } from '../services/tracing.mts'
import type { RequestListener } from 'node:http'
import { createRouteRateLimiter } from '@vouchington/rate-limit'
import { RateLimiter } from 'valkyries/rate-limiter'
import { sessionValkeyClient } from '../data-stores/valkey/clients.mts'

const limiter = new RateLimiter({
  prefix: 'funraise:requests',
  client: sessionValkeyClient,
  ttlSeconds: 60,
})
// Valkyries refuses the request that reaches the threshold. Allow 40 statement
// pages plus 20 retries per administrator without bypassing the shared IP cap.
const thresholds = new Map([
  ['mail', 5],
  ['auth', 31],
  ['statement', 61],
  ['publish', 13],
  ['reply', 31],
  ['report', 11],
])
const check = createRouteRateLimiter({
  getBackend: () => limiter,
  hashedDimensions: new Set(['ip', 'email', 'userId']),
  resolvePolicy: route => ({
    threshold: thresholds.get(route) ?? 601,
    ttlSeconds: 60,
    failClosed: true,
  }),
})

export function limitEmail(email: string) {
  return check('mail', { email }, undefined)
}

// Independent per-account budgets keep a burst of replies from blocking reports.
export function limitSocial(action: 'publish' | 'reply' | 'report', userId: string) {
  return check(action, { userId }, undefined, { cost: 1 })
}

export function limitStatement(userId: string) {
  // Consume atomically so refused uploads don't extend the retry delay.
  return check('statement', { userId }, undefined, { cost: 1 })
}

export function guard(handler: RequestListener, preview: boolean): RequestListener {
  const serve = traced(handler)
  const allowed = preview
    ? ['http://127.0.0.1:3100', 'http://localhost:3100']
    : [process.env.WEB_ORIGIN]
  return async (req, res) => {
    if (req.url === '/health') return handler(req, res)
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      if (req.headers.origin && !allowed.includes(req.headers.origin)) {
        res.writeHead(403).end()
        return
      }
      const contentType = req.headers['content-type']?.split(';')[0].trim().toLowerCase()
      const image =
        /^\/api\/v1\/posts\/[a-f0-9-]+\/image$/iu.test(req.url ?? '') &&
        req.headers.origin &&
        ['image/png', 'image/jpeg', 'image/webp'].includes(contentType ?? '')
      if (!image && contentType !== 'application/json') {
        res.writeHead(415).end()
        return
      }
    }
    const bucket = req.url?.startsWith('/api/v1/auth/') ? 'auth' : 'api'
    const result = await check(bucket, { ip: req.socket.remoteAddress }, undefined)
    if (result.limited) {
      res.writeHead(429, { 'Retry-After': result.retryAfterSeconds }).end()
      return
    }
    return serve(req, res)
  }
}
