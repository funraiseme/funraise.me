import { petitionAccounting, publicAccounting } from './accounting.mts'
import { expect, test } from 'bun:test'
import { depositReceipt } from './receipt.mts'
import {
  approveCompletion, availableCents, openStore, pledgeCredit, recordConfirmedDeposit,
  requestCollection, setCompletionPermission,
} from './store.mts'

function fixture() {
  const db = openStore(':memory:')
  db.run("INSERT INTO users VALUES ('a','admin'), ('s','staff'), ('m','moderator'), ('u','member')")
  db.run("INSERT INTO petitions VALUES ('p','plant trees','parks'), ('q','plant trees','forests')")
  return db
}

const deposit = {
  depositId: 'processor:123', ownerId: 'u', asset: 'BTC', quantity: '0.00020000',
  valuationSource: 'Example', valuationCents: 1802, settledCents: 1775,
  receivedAt: new Date('2026-10-04T12:00:00Z'),
}

test('completion honors current staff grants and only admins may request collection once', () => {
  using db = fixture()
  expect(() => requestCollection(db, 'a', 'p')).toThrow('Collection denied')
  expect(() => setCompletionPermission(db, 's', 'staff', true)).toThrow('Permission change denied')
  for (const role of ['staff', 'moderator'] as const) {
    const id = role === 'staff' ? 's' : 'm'
    expect(() => approveCompletion(db, id, 'p', 'proof')).toThrow('Completion denied')
    setCompletionPermission(db, 'a', role, true)
    expect(() => approveCompletion(db, 'u', 'p', 'proof')).toThrow('Completion denied')
    const petition = role === 'staff' ? 'p' : 'q'
    approveCompletion(db, id, petition, 'proof')
    expect(() => requestCollection(db, id, petition)).toThrow('Collection denied')
    requestCollection(db, 'a', petition)
    expect(() => requestCollection(db, 'a', petition)).toThrow('already requested')
  }
  expect(db.query('SELECT petition_id, requested_by FROM collection_outbox ORDER BY petition_id').all())
    .toEqual([{ petition_id: 'p', requested_by: 'a' }, { petition_id: 'q', requested_by: 'a' }])
})

test('a revoked role loses approval and a completed petition rejects further pledges', () => {
  using db = fixture()
  setCompletionPermission(db, 'a', 'staff', true)
  setCompletionPermission(db, 'a', 'staff', false)
  expect(() => approveCompletion(db, 's', 'p', 'proof')).toThrow('Completion denied')
  expect(() => approveCompletion(db, 'a', 'p', ' ')).toThrow('Missing evidence')
  approveCompletion(db, 'a', 'p', 'proof')
  recordConfirmedDeposit(db, deposit)
  expect(() => pledgeCredit(db, 'u', 'p', 25)).toThrow('Pledge unavailable')
})

test('credits only settled cents once, isolates owners and prevents overspending across petitions', () => {
  using db = fixture()
  expect(recordConfirmedDeposit(db, deposit)).toBe('credited')
  expect(recordConfirmedDeposit(db, deposit)).toBe('duplicate')
  expect(() => recordConfirmedDeposit(db, { ...deposit, ownerId: 'a' })).toThrow('Conflicting deposit')
  expect(availableCents(db, 'a')).toBe(0n)
  expect(availableCents(db, 'u')).toBe(1775n)
  pledgeCredit(db, 'u', 'p', 1200)
  expect(() => pledgeCredit(db, 'u', 'q', 576)).toThrow('Pledge unavailable')
  pledgeCredit(db, 'u', 'q', 575)
  expect(availableCents(db, 'u')).toBe(0n)
})

test('rejects invalid amounts without funding the account', () => {
  using db = fixture()
  expect(() => recordConfirmedDeposit(db, { ...deposit, quantity: '0.00' })).toThrow('Invalid deposit')
  expect(() => recordConfirmedDeposit(db, { ...deposit, settledCents: 0.25 })).toThrow('Invalid USD cents')
  expect(() => pledgeCredit(db, 'u', 'p', -1)).toThrow('Invalid USD cents')
  expect(availableCents(db, 'u')).toBe(0n)
})

test('localized payment receipt preserves deposit valuation and settled dollars for its owner', () => {
  using db = fixture()
  recordConfirmedDeposit(db, deposit)
  expect(() => depositReceipt(db, 'm', deposit.depositId, 'es')).toThrow('Deposit unavailable')
  const receipt = depositReceipt(db, 'u', deposit.depositId, 'en')
  expect(receipt.text).toContain('0.00020000 BTC')
  expect(receipt.text).toContain('18.02')
  expect(receipt.text).toContain('17.75')
  expect(receipt.text).toContain('Example')
  expect(receipt.text).toContain('processor:123')
  const spanish = depositReceipt(db, 'u', deposit.depositId, 'es')
  expect(spanish.subject).toBe('Recibo de depósito')
  expect(spanish.text).toContain('17,75')
})

test('public totals reconcile without exposing donors or combining beneficiaries', () => {
  using db = fixture()
  recordConfirmedDeposit(db, deposit)
  pledgeCredit(db, 'u', 'p', 1200)
  expect(publicAccounting(db)).toEqual({
    currency: 'USD', creditedCents: '1775', availableCents: '575', reservedCents: '1200',
  })
  expect(petitionAccounting(db, 'p')).toEqual({ currency: 'USD', charityId: 'parks', reservedCents: '1200' })
  expect(petitionAccounting(db, 'q')).toEqual({ currency: 'USD', charityId: 'forests', reservedCents: '0' })
  expect(petitionAccounting(db, 'missing')).toBeNull()
})
