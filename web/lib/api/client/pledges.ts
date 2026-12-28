'use client'

import { ClientRequest } from '@vouchington/api-client'

const clientApi = new ClientRequest()

async function ensurePreviewSession() {
  await clientApi.post('/api/v1/preview-sessions', {})
}

export async function submitPledge(id: string, charityId: string, usdCents: number) {
  if (navigator.locks) await navigator.locks.request('funraise-preview-session', ensurePreviewSession)
  else await ensurePreviewSession()
  return clientApi.post<{ pledge: { charityId: string; usdCents: number } }>(
    `/api/v1/petitions/${encodeURIComponent(id)}/pledges`,
    { charityId, usdCents },
  )
}
