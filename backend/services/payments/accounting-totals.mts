export type Charity = { charityId: string; charityName: string }

export function amounts(charity: Charity) {
  return {
    ...charity,
    pledges: 0,
    pledgedCents: 0n,
    pendingCents: 0n,
    declinedCents: 0n,
    uncertainCents: 0n,
    settledCents: 0n,
    feesCents: 0n,
    refundsCents: 0n,
    disputesCents: 0n,
    payoutsCents: 0n,
    linkedGrantCents: 0n,
    grantMismatches: 0,
  }
}
export function publicAmounts(a: ReturnType<typeof amounts>) {
  const balance = a.settledCents - a.feesCents - a.refundsCents - a.disputesCents - a.payoutsCents
  return {
    charityId: a.charityId,
    charityName: a.charityName,
    pledges: a.pledges,
    pledgedCents: String(a.pledgedCents),
    pendingCents: String(a.pendingCents),
    declinedCents: String(a.declinedCents),
    uncertainCents: String(a.uncertainCents),
    settledCents: String(a.settledCents),
    feesCents: String(a.feesCents),
    refundsCents: String(a.refundsCents),
    disputesCents: String(a.disputesCents),
    payoutsCents: String(a.payoutsCents),
    linkedGrantCents: String(a.linkedGrantCents),
    grantMismatches: a.grantMismatches,
    balanceCents: String(balance),
  }
}

// Sum the published rows so readers can reproduce each comparison from the JSON.
// Opposing grant errors can cancel in the sum, so compare individual links too.
export function ledgerChecks(
  charities: ReturnType<typeof publicAmounts>[],
  pledged: bigint,
  ledgerBalance: bigint,
) {
  let allocated = 0n
  let balances = 0n
  let payouts = 0n
  let grants = 0n
  let mismatches = 0
  for (const row of charities) {
    allocated += BigInt(row.pledgedCents)
    balances += BigInt(row.balanceCents)
    payouts += BigInt(row.payoutsCents)
    grants += BigInt(row.linkedGrantCents)
    mismatches += row.grantMismatches
  }
  return {
    charityPledgedCents: String(allocated),
    charityBalanceCents: String(balances),
    ledgerBalanceCents: String(ledgerBalance),
    payoutsCents: String(payouts),
    linkedGrantCents: String(grants),
    grantMismatches: mismatches,
    matched:
      allocated === pledged && balances === ledgerBalance && payouts === grants && mismatches === 0,
  }
}
