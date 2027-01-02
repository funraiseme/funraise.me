'use client'

import { ApiError } from '@vouchington/api-client'
import { createContext } from 'react'

export function pledgeFailure(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'session'
    if (error.status === 409 || error.status === 422) return 'failed'
  }
  return 'unknown'
}

export type Notice = { id: string; text: string; error?: boolean }
export const PledgeFeedback = createContext<((notice: Notice) => void) | null>(null)
