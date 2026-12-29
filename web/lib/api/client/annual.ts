'use client'
import { clientApi } from './instance'

export function annualReport(year: string, petitionId?: string) {
  const path = petitionId ? `/api/v1/payments/grants/${petitionId}` : '/api/v1/payments/annual'
  return clientApi.get<{ year: string; testLedger: true; taxReceipt: false }>(path, {
    searchParams: { year },
  })
}
