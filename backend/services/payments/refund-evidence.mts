import { matchesSale, paymentProvider, sandbox } from './gateway.mts'

export type RefundSale = { id: string; provider_reference: string; usd_minor_units: string }
export type RefundCredit = { event_reference: string; usd_minor_units: string }

async function lookup(reference: string) {
  try {
    return await sandbox().transaction.find(reference)
  } catch (err) {
    if (err instanceof Error && err.name === 'notFoundError') return null
    throw err
  }
}

export async function refundEvidence(
  row: RefundSale,
  holdForDispute?: (sale: RefundSale) => Promise<void>,
  observation?: (() => void) | 'release',
): Promise<RefundCredit[] | 'sale' | 'credits'> {
  if (paymentProvider() !== 'braintree_sandbox') throw new Error('Refund lookup requires sandbox')
  const sale = await lookup(row.provider_reference)
  if (
    !sale ||
    !matchesSale(sale, row.id, row.provider_reference, row.usd_minor_units) ||
    sale.status !== 'settled'
  ) {
    return 'sale'
  }
  if (sale.disputes !== undefined && (!Array.isArray(sale.disputes) || sale.disputes.length > 0)) {
    if (!holdForDispute) return 'sale'
    await holdForDispute(row)
  }
  if (
    typeof observation === 'function' &&
    Array.isArray(sale.disputes) &&
    sale.disputes.length === 0
  )
    observation()
  if (
    observation === 'release' &&
    (sale.refundIds === undefined || sale.gatewayRejectionReason === 'duplicate')
  )
    return 'sale'
  const ids = sale.refundIds === undefined ? [] : sale.refundIds
  if (
    !Array.isArray(ids) ||
    ids.length > 8 ||
    new Set(ids).size !== ids.length ||
    ids.some(id => typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/u.test(id))
  ) {
    return 'credits'
  }
  return verifyCredits(row, ids, observation === 'release')
}

async function verifyCredits(
  row: RefundSale,
  ids: string[],
  release: boolean,
): Promise<RefundCredit[] | 'credits'> {
  const refunds = await Promise.all(ids.map(lookup))
  let total = 0n
  const credits: RefundCredit[] = []
  for (const [index, refund] of refunds.entries()) {
    if (
      !refund ||
      refund.id !== ids[index] ||
      refund.refundedTransactionId !== row.provider_reference ||
      refund.type !== 'credit' ||
      refund.currencyIsoCode !== 'USD' ||
      typeof refund.amount !== 'string' ||
      !/^(0|[1-9]\d{0,16})\.\d{2}$/u.test(refund.amount)
    )
      return 'credits'
    const cents = BigInt(refund.amount.replace('.', ''))
    if (cents <= 0n || cents > BigInt(row.usd_minor_units)) return 'credits'
    if (release && refund.status !== 'settled') return 'credits'
    if (
      [
        'submitted_for_settlement',
        'settling',
        'settlement_pending',
        'settlement_declined',
        'processor_declined',
        'gateway_rejected',
        'voided',
      ].includes(refund.status)
    )
      continue
    if (refund.status !== 'settled') return 'credits'
    total += cents
    if (total > BigInt(row.usd_minor_units)) return 'credits'
    credits.push({ event_reference: `adjustment:${refund.id}`, usd_minor_units: String(cents) })
  }
  return credits
}
