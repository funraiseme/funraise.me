interface Origins {
  API_ORIGIN: string
  WEB_ORIGIN: string
  STAGING_RELEASE?: string
}

export default {
  fetch(request: Request, env: Origins) {
    return forward(request, env, fetch)
  },
}

export async function forward(
  request: Request,
  env: Origins,
  send: (request: Request) => Promise<Response>,
): Promise<Response> {
  const url = new URL(request.url)
  const api = url.pathname === '/api' || url.pathname.startsWith('/api/')
  const origin = URL.parse(api ? env.API_ORIGIN : env.WEB_ORIGIN)
  if (
    !origin ||
    origin.protocol !== 'https:' ||
    origin.href !== `${origin.origin}/` ||
    origin.origin === url.origin
  ) {
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
  origin.pathname = url.pathname
  origin.search = url.search
  const upstream = new Request(origin, request)
  upstream.headers.delete('x-forwarded-host')
  upstream.headers.delete('x-forwarded-for')
  upstream.headers.delete('forwarded')
  const response = await send(new Request(upstream, { redirect: 'manual' }))
  const result = new Response(response.body, response)
  // An upstream or caller cannot impersonate the deployed edge revision.
  result.headers.delete('X-Funraise-Release')
  if (env.STAGING_RELEASE && /^[a-f0-9]{64}$/u.test(env.STAGING_RELEASE))
    result.headers.set('X-Funraise-Release', env.STAGING_RELEASE)
  result.headers.set('X-Content-Type-Options', 'nosniff')
  result.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  if (api) result.headers.set('Cache-Control', 'private, no-store')
  return result
}
