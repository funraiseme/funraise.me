'use client'
import type { Challenge } from './account'
import { clientApi } from './instance'

export function exportRecords(cursor?: string) {
  return clientApi.get<{ accountId: string; records: unknown[]; nextCursor: string | null }>(
    '/api/v1/me/export',
    { searchParams: { cursor } },
  )
}
export function clearInbox() {
  return clientApi.post('/api/v1/me/clear-inbox', { confirm: true })
}
export function deletionCode() {
  return clientApi.post<Challenge>('/api/v1/me/deletion-code', {})
}
export function deleteAccount(challengeId: string, code: string) {
  return clientApi.post('/api/v1/me/delete', { confirm: true, challengeId, code })
}
