import { createPsql } from '@vouchington/postgres'
import sql from 'sql-template-strings'

// Seed overlapping holds on one preview donation to test their independent release.
export async function seedPaymentHolds(petitionId: string, charityId: string) {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) throw new Error('Set DATABASE_URL for the preview fixture')
  const db = createPsql({ connectionString, migrationExtensions: [] })
  try {
    const result = await db.write(sql`/* seedPreviewPaymentHolds */
      WITH held AS (
      INSERT INTO payment_dispute_reviews (charge_id)
      SELECT c.id FROM payment_charges c
      JOIN card_pledges p USING (owner_user_id, petition_id, charity_id)
      JOIN payment_methods m USING (owner_user_id, card_id)
      WHERE current_database() LIKE 'voucha-tmp-%' AND m.provider = 'preview'
        AND c.petition_id = ${petitionId} AND c.charity_id = ${charityId} AND c.state = 'settled'
      ORDER BY c.id RETURNING charge_id
      ), notice AS (
        UPDATE payment_notification_deliveries SET claimed_at = now() - interval '20 minutes', attempts = 1
        WHERE charge_id IN (SELECT charge_id FROM held) AND sent_at IS NULL
      ), refund AS (
        INSERT INTO payment_refund_reviews (charge_id, reason)
        SELECT charge_id, 'sale' FROM held ORDER BY charge_id
      )
      INSERT INTO dispute_observations (charge_id, cleared_at)
      SELECT charge_id, now() FROM held ORDER BY charge_id
    `)
    if (result.rowCount !== 1) throw new Error('Expected one settled preview donation')
  } finally {
    await db.close()
  }
}
