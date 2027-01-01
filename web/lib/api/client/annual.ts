'use client'
import { clientApi } from './instance'

type Report = { year: string; testLedger: true; taxReceipt: false; inProgress: boolean } & (
  | { scope: 'myPayments' }
  | {
      scope: 'grants'
      petitionId: string
      charities: {
        charityId: string
        charityName: string
        openingCents: string
        settledCents: string
        feesCents: string
        refundsCents: string
        disputesCents: string
        payoutsCents: string
        closingCents: string
      }[]
    }
)

export function annualReport(year: string, petitionId?: string) {
  const path = petitionId ? `/api/v1/payments/grants/${petitionId}` : '/api/v1/payments/annual'
  return clientApi.get<Report>(path, {
    searchParams: { year },
  })
}
