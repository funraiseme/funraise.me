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

export function pledgeCard(
  db: Database, ownerId: string, cardId: string, petitionId: string, usdCents: number,
) {
  if (!Number.isSafeInteger(usdCents) || usdCents <= 0) throw new Error('Invalid USD cents')
  const result = db.query(`
    INSERT INTO card_pledges (owner_id, card_id, petition_id, usd_cents)
    SELECT owner_id, card_id, ?, ? FROM saved_cards
    WHERE owner_id = ? AND card_id = ?
      AND NOT EXISTS (SELECT 1 FROM completions WHERE petition_id = ?)
    ON CONFLICT (owner_id, petition_id) DO NOTHING
  `).run(petitionId, usdCents, ownerId, cardId, petitionId)
  if (!result.changes) throw new Error('Pledge unavailable')
}
