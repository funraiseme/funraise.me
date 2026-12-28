import { petitionAccounting, publicAccounting } from './accounting.mts'
import { expect, test } from 'bun:test'
import { pledgeConfirmation } from './confirmation.mts'
import {
  approveCompletion, openStore, pledgeCard,
  requestCollection, setCompletionPermission,
} from './store.mts'

function fixture() {
  const db = openStore(':memory:')
  db.run("INSERT INTO users VALUES ('a','admin'), ('s','staff'), ('m','moderator'), ('u','member')")
  db.run("INSERT INTO petitions VALUES ('p','plant trees','parks'), ('q','plant trees','forests')")
  db.run("INSERT INTO saved_cards VALUES ('u','test-card')")
  return db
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
  expect(() => pledgeCard(db, 'u', 'test-card', 'p', 25)).toThrow('Pledge unavailable')
})

test('only the card owner can pledge a positive whole number of cents once per petition', () => {
  using db = fixture()
  for (const cents of [0, -1, 0.25, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => pledgeCard(db, 'u', 'test-card', 'p', cents)).toThrow('Invalid USD cents')
  }
  expect(() => pledgeCard(db, 'm', 'test-card', 'p', 500)).toThrow('Pledge unavailable')
  pledgeCard(db, 'u', 'test-card', 'p', 1200)
  expect(() => pledgeCard(db, 'u', 'test-card', 'p', 500)).toThrow('Pledge unavailable')
  expect(publicAccounting(db)).toEqual({ currency: 'USD', pledgedCents: '1200' })
  expect(petitionAccounting(db, 'p')).toEqual({ currency: 'USD', charityId: 'parks', pledgedCents: '1200' })
  expect(petitionAccounting(db, 'q')).toEqual({ currency: 'USD', charityId: 'forests', pledgedCents: '0' })
  expect(petitionAccounting(db, 'missing')).toBeNull()
  expect(db.query('SELECT * FROM collection_outbox').all()).toEqual([])
})

test('confirmation tells the supporter the card has not been charged', () => {
  using db = fixture()
  pledgeCard(db, 'u', 'test-card', 'p', 1775)
  expect(() => pledgeConfirmation(db, 'm', 'p', 'en')).toThrow('Pledge unavailable')
  const english = pledgeConfirmation(db, 'u', 'p', 'en')
  expect(english.text).toContain('17.75')
  expect(english.text).toContain('have not charged')
  expect(english.text).toContain('plant trees')
  expect(english.text).not.toContain('test-card')
  const spanish = pledgeConfirmation(db, 'u', 'p', 'es')
  expect(spanish.text).toContain('17,75')
  expect(spanish.text).toContain('No hemos cobrado')
})
