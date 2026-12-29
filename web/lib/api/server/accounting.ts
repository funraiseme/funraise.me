import { ApiError } from '@vouchington/api-client'
import { notFound } from 'next/navigation'
import { cache } from 'react'
import { serverApi } from './instance'

type Totals = { currency: 'USD'; pledgedCents: string }
type Pledges = Totals & {
  charities: { charityId: string; charityName: string; pledgedCents: string }[]
}
type Payments = {
  currency: 'USD'
  charities: {
    charityId: string
    charityName: string
    pendingCents: string
    declinedCents: string
    uncertainCents: string
    settledCents: string
    feesCents: string
    refundsCents: string
    disputesCents: string
    payoutsCents: string
    balanceCents: string
  }[]
}

type Summary = Totals &
  Omit<
    Payments['charities'][number],
    'charityId' | 'charityName' | 'pendingCents' | 'uncertainCents' | 'declinedCents'
  >
type Index = {
  currentMonth: string
  accounting: Summary
  petitions: { id: string; title: string | null; pledgedCents: string }[]
  nextCursor: string | null
}

export const allPledges = cache(async function allPledges(cursor?: string) {
  return serverApi.get<Index>('/api/v1/accounting', { searchParams: { cursor } })
})

export const petitionLedger = cache(async function petitionLedger(id: string) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(id)) notFound()
  try {
    const [pledges, payments] = await Promise.all([
      serverApi.get<{ accounting: Pledges }>(`/api/v1/accounting/${id}`),
      serverApi.get<{ accounting: Payments }>(`/api/v1/payments/accounting/${id}`),
    ])
    if (pledges.accounting.currency !== 'USD' || payments.accounting.currency !== 'USD')
      throw new Error('Unexpected accounting currency')
    const amounts = new Map(
      pledges.accounting.charities.map(item => [item.charityId, item.pledgedCents]),
    )
    const charities = payments.accounting.charities.map(payment => {
      const pledgedCents = amounts.get(payment.charityId)
      if (pledgedCents === undefined) throw new Error('Missing pledge total')
      return { payment, pledgedCents }
    })
    if (charities.length !== amounts.size) throw new Error('Missing payment totals')
    return {
      currency: pledges.accounting.currency,
      pledgedCents: pledges.accounting.pledgedCents,
      charities,
    }
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound()
    throw err
  }
})

type MonthlyReport = {
  currentMonth: string
  month: string
  timeZone: 'UTC'
  currency: 'USD'
  inProgress: boolean
  totals: Omit<Summary, 'currency' | 'pledgedCents' | 'balanceCents'> & {
    newPledgesCents: string
    canceledPledgesCents: string
    netChangeCents: string
  }
}

type CharityBalances = Pick<MonthlyReport, 'month' | 'currency' | 'timeZone' | 'inProgress'> & {
  scope: 'charityBalances'
  testLedger: true
  cursor: string | null
  nextCursor: string | null
  charities: (Omit<MonthlyReport['totals'], 'newPledgesCents' | 'canceledPledgesCents'> & {
    charityId: string
    charityName: string
    openingCents: string
    closingCents: string
  })[]
}
export const monthLedger = cache(async function monthLedger(month: string, cursor?: string) {
  if (typeof month !== 'string' || !/^\d{4}-\d{2}$/u.test(month)) notFound()
  try {
    const [report, balances] = await Promise.all([
      serverApi.get<MonthlyReport>(`/api/v1/accounting/months/${month}`),
      serverApi.get<CharityBalances>(`/api/v1/accounting/months/${month}/charities`, {
        searchParams: { cursor },
      }),
    ])
    return { ...report, balances }
  } catch (err) {
    if (err instanceof ApiError && err.status === 422) notFound()
    throw err
  }
})

type Allocation = Omit<Payments['charities'][number], 'charityId' | 'charityName'> & {
  pledgedCents: string
}
type CharityReport = {
  charityId: string
  charityName: string
  currency: 'USD'
  petitionCount: number
  activeCount: number
  reviews: number
  rating: string | null
  totals: Allocation
  petitions: (Allocation & { id: string; title: string | null; active: boolean })[]
  nextCursor: string | null
}

export const charityLedger = cache(async function charityLedger(
  id: string,
  activeOnly: boolean,
  cursor?: string,
) {
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(id))
    notFound()
  try {
    return await serverApi.get<CharityReport>(`/api/v1/accounting/charities/${id}`, {
      searchParams: { cursor, active: activeOnly ? 'true' : undefined },
    })
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 422)) notFound()
    throw err
  }
})
