import { ServerRequest } from '@vouchington/api-client'
import { cookies } from 'next/headers'
import { cache } from 'react'

export type Petition = {
  pledgedCents: string
  charities: { charityId: string; charityName: string; pledgedCents: string; ownCents: string | null }[]
}

const serverApi = new ServerRequest({
  baseUrl: 'http://127.0.0.1:3200',
  fetchInit: { cache: 'no-store' },
  async resolveHeaders(): Promise<Record<string, string>> {
    const session = (await cookies()).get('preview-session')
    return session ? { Cookie: `preview-session=${encodeURIComponent(session.value)}` } : {}
  },
})

export const readPetition = cache(async function readPetition(id: string) {
  const response = await serverApi.get<{ petition: Petition }>(`/api/v1/petitions/${encodeURIComponent(id)}`)
  return response.petition
})
