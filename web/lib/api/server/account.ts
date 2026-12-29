import { cache } from 'react'
import { serverApi } from './instance'

export type User = {
  id: string
  name: string
  role: 'admin' | 'member' | 'moderator' | 'staff'
  cardId: string | null
  cardReminder: boolean
}
export const accountState = cache(async function accountState() {
  return serverApi.get<{ user: User | null; preview: boolean }>('/api/v1/me')
})
export async function currentUser() {
  return (await accountState()).user
}
