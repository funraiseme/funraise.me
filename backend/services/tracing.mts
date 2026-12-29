import { AsyncLocalStorage } from 'node:async_hooks'
import { randomBytes } from 'node:crypto'
import type { RequestListener } from 'node:http'

const active = new AsyncLocalStorage<string>()
const format = /^00-([0-9a-f]{32})-([0-9a-f]{16})-0[01]$/u

export function collectionTrace() {
  return active.getStore() ?? null
}

// Accept only fixed-width trace context. Never echo opaque caller headers,
// tracestate, URLs, authorization, job payloads or provider errors.
export function startSpan(service: 'api' | 'dispatch' | 'worker', parent: unknown) {
  const match = typeof parent === 'string' && parent.length === 55 ? format.exec(parent) : null
  const valid = match && !/^0+$/u.test(match[1]) && !/^0+$/u.test(match[2])
  const traceId = valid ? match[1] : randomBytes(16).toString('hex')
  const parentId = valid ? match[2] : null
  const spanId = randomBytes(8).toString('hex')
  const started = performance.now()
  return {
    context: `00-${traceId}-${spanId}-01`,
    finish(status: number | 'completed' | 'failed' | 'aborted') {
      const elapsedMs = Math.round(performance.now() - started)
      console.info(
        JSON.stringify({ event: 'trace', service, traceId, parentId, spanId, status, elapsedMs }),
      )
    },
  }
}

export function traced(handler: RequestListener): RequestListener {
  return (req, res) => {
    const span = startSpan('api', req.headers.traceparent)
    res.setHeader('X-Trace-Id', span.context.slice(3, 35))
    res.once('close', () => span.finish(res.writableFinished ? res.statusCode : 'aborted'))
    return active.run(span.context, () => handler(req, res))
  }
}
