import { ServerRequest } from '@vouchington/api-client'
import { cookies } from 'next/headers'

export const serverApi = new ServerRequest({
  baseUrl: () => process.env.API_ORIGIN ?? 'http://127.0.0.1:3200',
  fetchInit: { cache: 'no-store' },
  async resolveHeaders(): Promise<Record<string, string>> {
    const jar = await cookies()
    const session = ['funraise-session', 'preview-session'].flatMap(name => {
      const value = jar.get(name)?.value
      return value ? [`${name}=${encodeURIComponent(value)}`] : []
    })
    return session.length ? { Cookie: session.join('; ') } : {}
  },
})
