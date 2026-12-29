import { cache } from 'react'
import { newTrace, webSpan } from '../trace'
import { ServerRequest } from '@vouchington/api-client'
import { cookies } from 'next/headers'

// React scopes the root to this render, even when several loaders fetch in parallel.
const renderTrace = cache(newTrace)

export const serverApi = new ServerRequest({
  baseUrl: () => process.env.API_ORIGIN ?? 'http://127.0.0.1:3200',
  fetchInit: { cache: 'no-store' },
  async resolveHeaders(): Promise<Record<string, string>> {
    const jar = await cookies()
    const session = ['funraise-session', 'preview-session'].flatMap(name => {
      const value = jar.get(name)?.value
      return value ? [`${name}=${encodeURIComponent(value)}`] : []
    })
    const { traceId, spanId, traceparent } = webSpan(renderTrace())
    console.info(
      JSON.stringify({ event: 'trace', service: 'web', traceId, spanId, status: 'dispatched' }),
    )
    return session.length ? { Cookie: session.join('; '), traceparent } : { traceparent }
  },
})
