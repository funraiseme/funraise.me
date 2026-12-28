import { Database } from 'bun:sqlite'
import schema from "./schema.sql" with { type: "text" }

export function openStore(path: string) {
  const db = new Database(path, { create: true, strict: true })
  try {
    db.exec(schema)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

export function setCompletionPermission(
  db: Database, adminId: string, role: 'staff' | 'moderator', enabled: boolean,
) {
  const result = db.query(`
    UPDATE completion_permissions SET enabled = ?, updated_by = ?
    WHERE role = ? AND role IN ('staff','moderator')
      AND EXISTS (SELECT 1 FROM users WHERE id = ? AND role = 'admin')
  `).run(Number(enabled), adminId, role, adminId)
  if (!result.changes) throw new Error('Permission change denied')
}

export function approveCompletion(db: Database, actorId: string, petitionId: string, evidence: string) {
  if (!evidence.trim()) throw new Error('Missing evidence')
  const result = db.query(`
    INSERT INTO completions (petition_id, approved_by, evidence)
    SELECT ?, users.id, ? FROM users
    JOIN completion_permissions USING (role)
    WHERE users.id = ? AND enabled = 1
    ON CONFLICT (petition_id) DO NOTHING
  `).run(petitionId, evidence, actorId)
  if (!result.changes) throw new Error('Completion denied or already approved')
}

export function requestCollection(db: Database, adminId: string, petitionId: string) {
  const result = db.query(`
    INSERT INTO collection_outbox (petition_id, requested_by)
    SELECT petition_id, ? FROM completions WHERE petition_id = ?
      AND EXISTS (SELECT 1 FROM users WHERE id = ? AND role = 'admin')
    ON CONFLICT (petition_id) DO NOTHING
  `).run(adminId, petitionId, adminId)
  if (!result.changes) throw new Error('Collection denied or already requested')
}

type Deposit = {
  depositId: string
  ownerId: string
  asset: string
  quantity: string
  settledCents: number
  valuationCents: number
  valuationSource: string
  receivedAt: Date
}

function requireCents(value: number) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error('Invalid USD cents')
}

export function recordConfirmedDeposit(db: Database, deposit: Deposit) {
  const { depositId, ownerId, asset, quantity, settledCents, valuationCents, valuationSource, receivedAt } = deposit
  requireCents(settledCents)
  requireCents(valuationCents)
  if (!depositId.trim() || !valuationSource.trim() || !/^[A-Z0-9]{1,16}$/u.test(asset) ||
      !/^\d+(?:\.\d+)?$/u.test(quantity) || !/[1-9]/u.test(quantity)) {
    throw new Error('Invalid deposit')
  }
  const result = db.query(`
    INSERT INTO deposits (deposit_id, owner_id, asset, quantity, usd_cents, valuation_cents, valuation_source, received_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (deposit_id) DO NOTHING
  `).run(depositId, ownerId, asset, quantity, settledCents, valuationCents, valuationSource, receivedAt.toISOString())
  if (result.changes) return 'credited'
  const identical = db.query(`
    SELECT 1 FROM deposits WHERE deposit_id = ? AND owner_id = ? AND asset = ?
      AND quantity = ? AND usd_cents = ? AND valuation_cents = ? AND valuation_source = ? AND received_at = ?
  `).get(depositId, ownerId, asset, quantity, settledCents, valuationCents, valuationSource, receivedAt.toISOString())
  if (!identical) throw new Error('Conflicting deposit')
  return 'duplicate'
}

const availableCredit = `
  SELECT COALESCE((SELECT SUM(usd_cents) FROM deposits WHERE owner_id = ?), 0)
    - COALESCE((SELECT SUM(usd_cents) FROM credit_pledges WHERE owner_id = ?), 0) AS cents
`

export function availableCents(db: Database, ownerId: string) {
  const balance = db.query<{ cents: bigint }, [string, string]>(availableCredit)
    .safeIntegers(true).get(ownerId, ownerId)
  if (!balance) throw new Error('Balance unavailable')
  return balance.cents
}

export function pledgeCredit(db: Database, ownerId: string, petitionId: string, usdCents: number) {
  requireCents(usdCents)
  const result = db.query(`
    INSERT INTO credit_pledges (owner_id, petition_id, usd_cents)
    SELECT ?, ?, ? WHERE ? <= (${availableCredit})
      AND NOT EXISTS (SELECT 1 FROM completions WHERE petition_id = ?)
    ON CONFLICT (owner_id, petition_id) DO NOTHING
  `).run(ownerId, petitionId, usdCents, usdCents, ownerId, ownerId, petitionId)
  if (!result.changes) throw new Error('Pledge unavailable')
}
