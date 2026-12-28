interface Origins {
  API_ORIGIN: string
  WEB_ORIGIN: string
}

export default {
  fetch(request: Request, env: Origins) {
    return forward(request, env, fetch)
  },
}

export async function forward(request: Request, env: Origins, send: (request: Request) => Promise<Response>): Promise<Response> {
  const url = new URL(request.url)
  const api = url.pathname === '/api' || url.pathname.startsWith('/api/')
  const origin = new URL(api ? env.API_ORIGIN : env.WEB_ORIGIN)
  if (origin.protocol !== 'https:') return new Response(null, { status: 503 })
  origin.pathname = api ? url.pathname.slice(4) || '/' : url.pathname
  origin.search = url.search
  const upstream = new Request(origin, request)
  upstream.headers.delete('x-forwarded-host')
  upstream.headers.delete('x-forwarded-for')
  upstream.headers.delete('forwarded')
  const response = await send(new Request(upstream, { redirect: 'manual' }))
  const result = new Response(response.body, response)
  result.headers.set('X-Content-Type-Options', 'nosniff')
  result.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  if (api) result.headers.set('Cache-Control', 'private, no-store')
  return result
}
