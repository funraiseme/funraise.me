import { expect, test } from 'bun:test'
import worker, { forward } from './index.ts'

const env = { WEB_ORIGIN: 'https://web.example', API_ORIGIN: 'https://api.example' }

const send = (upstream: Request) => Promise.resolve(new Response(upstream.url))

test('edge keeps API path and query on its fixed origin and blocks caching', async () => {
  const request = new Request('https://site.example/api//external.example/path?q=a', {
    headers: { 'x-forwarded-host': 'external.example' },
  })
  const result = await forward(request, env, upstream => {
    expect(upstream.url).toBe('https://api.example/api//external.example/path?q=a')
    expect(upstream.headers.has('x-forwarded-host')).toBe(false)
    expect(upstream.redirect).toBe('manual')
    return Promise.resolve(new Response('ok'))
  })
  expect(result.headers.get('cache-control')).toBe('private, no-store')
  expect(await result.text()).toBe('ok')
})

test('edge preserves the web origin and refuses plaintext origins', async () => {
  const request = new Request('https://site.example/es')

  expect(await (await forward(request, env, send)).text()).toBe('https://web.example/es')
  expect((await worker.fetch(request, { ...env, WEB_ORIGIN: 'http://web.example' })).status).toBe(
    503,
  )
})

test.each([
  '',
  'missing-origin',
  'https://site.example',
  'https://api.example/path',
  'https://api.example?query=1',
  'https://api.example#fragment',
  'https://user@api.example',
])('invalid edge binding %s stops before forwarding', async binding => {
  const request = new Request('https://site.example/api/v1/me')
  const result = await forward(request, { ...env, API_ORIGIN: binding }, () => {
    throw new Error('Invalid origin must not receive a request')
  })
  expect(result.status).toBe(503)
  expect(result.headers.get('cache-control')).toBe('no-store')
})

const sendStale = () =>
  Promise.resolve(new Response(null, { headers: { 'X-Funraise-Release': 'wrong' } }))

test('only the staging binding identifies the current edge release', async () => {
  const request = new Request('https://site.example/accounting')
  const stale = await forward(request, env, sendStale)
  expect(stale.headers.has('X-Funraise-Release')).toBe(false)
  const release = 'a'.repeat(64)
  const checked = await forward(request, { ...env, STAGING_RELEASE: release }, sendStale)
  expect(checked.headers.get('X-Funraise-Release')).toBe(release)
})
