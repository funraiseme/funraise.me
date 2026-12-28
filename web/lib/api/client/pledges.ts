'use client'

import { clientApi } from './instance'

async function ensurePreviewSession() {
  await clientApi.post('/api/v1/preview-sessions', {})
}

export async function submitPledge(
  id: string,
  charityId: string,
  usdCents: number,
  guest: boolean,
) {
  if (guest) {
    if (navigator.locks)
      await navigator.locks.request('funraise-preview-session', ensurePreviewSession)
    else await ensurePreviewSession()
  }
  return clientApi.post<{ pledge: { charityId: string; usdCents: number } }>(
    `/api/v1/petitions/${encodeURIComponent(id)}/pledges`,
    { charityId, usdCents },
  )
}

export async function revokePledge(id: string, charityId: string) {
  await clientApi.post(`/api/v1/petitions/${encodeURIComponent(id)}/revoke`, { charityId })
}

export async function changePledgeCard(
  id: string,
  charityId: string,
  cardId: string,
  revision: string,
) {
  await clientApi.post(`/api/v1/petitions/${encodeURIComponent(id)}/change-card`, {
    charityId,
    cardId,
    revision,
    confirmed: true,
  })
}
