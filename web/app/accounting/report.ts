import type { petitionLedger } from '../../lib/api/server/accounting'

export const paymentFields = [
  'pendingCents',
  'declinedCents',
  'uncertainCents',
  'settledCents',
  'feesCents',
  'refundsCents',
  'disputesCents',
  'payoutsCents',
  'balanceCents',
] as const

type Ledger = Awaited<ReturnType<typeof petitionLedger>>

// Export just the visible ledger columns. Keep cent amounts exact, including negative balances.
export function reportUrl(petitionId: string, ledger: Ledger) {
  const charities = ledger.charities.map(payment => ({
    charityId: payment.charityId,
    charityName: payment.charityName,
    pledgedCents: payment.pledgedCents,
    pledges: payment.pledges,
    linkedGrantCents: payment.linkedGrantCents,
    grantMismatches: payment.grantMismatches,
    ...Object.fromEntries(paymentFields.map(field => [field, payment[field]])),
  }))
  const totals = Object.fromEntries(
    paymentFields.map(field => [
      field,
      String(ledger.charities.reduce((sum, payment) => sum + BigInt(payment[field]), 0n)),
    ]),
  )
  const { supporters, pledges, settled, withdrawn, withdrawnCents } = ledger.activity
  const status = ledger.reconciliation
  const checks = ledger.checks
  const report = {
    activity: { supporters, pledges, settled, withdrawn, withdrawnCents },
    reconciliation: status && {
      sourceAt: status.sourceAt,
      recordedAt: status.recordedAt,
      mismatch: status.mismatch,
      stale: status.stale,
    },
    checks: {
      charityPledgedCents: checks.charityPledgedCents,
      charityBalanceCents: checks.charityBalanceCents,
      ledgerBalanceCents: checks.ledgerBalanceCents,
      payoutsCents: checks.payoutsCents,
      linkedGrantCents: checks.linkedGrantCents,
      grantMismatches: checks.grantMismatches,
      matched: checks.matched,
    },
    petitionId,
    currency: ledger.currency,
    testLedger: true,
    totals: { pledgedCents: ledger.pledgedCents, ...totals },
    charities,
  }
  return `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(report, null, 2))}`
}
