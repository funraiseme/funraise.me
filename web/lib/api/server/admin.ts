import { serverApi } from './instance'

type Page = { nextCursor: string | null }
type Petition = { id: string; title: string; evidence: string | null; queued: boolean }
type Report = { id: string; title: string; body: string; reason: string; reporterName: string }
type Account = { id: string; name: string; role: string; suspended: boolean }

export function petitions(cursor?: string) {
  return serverApi.get<Page & { petitions: Petition[] }>('/api/v1/admin/petitions', { searchParams: { cursor } })
}
export function reports(cursor?: string) {
  return serverApi.get<Page & { reports: Report[] }>('/api/v1/reports', { searchParams: { cursor } })
}
export function accounts(cursor?: string) {
  return serverApi.get<Page & { users: Account[] }>('/api/v1/admin/accounts', { searchParams: { cursor } })
}
export function completionPermissions() {
  return serverApi.get<{ permissions: Record<string, boolean> }>('/api/v1/admin/permissions')
}
export function reviews() {
  return serverApi.get<{ settings: Record<string, boolean> }>('/api/v1/review-settings')
}
