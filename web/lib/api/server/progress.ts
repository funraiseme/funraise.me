import { serverApi } from './instance'
type Progress = {
  supporters: string
  firstPledge: string | null
  approved: string | null
  requested: string | null
  settled: string | null
  granted: string | null
}
export function progress(id: string) {
  return serverApi.get<Progress>(`/api/v1/petitions/${encodeURIComponent(id)}/progress`)
}
