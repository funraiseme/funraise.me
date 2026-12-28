import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { chargeCard, paymentProvider, type Provider } from './gateway.mts'

type Attempt = { id: string; vault_token: string; usd_minor_units: string; provider: Provider }

export async function collectPledge(chargeId: string) {
  // A crash or lost response leaves the row uncertain. No redelivery can enter the gateway again.
  const { rows } = await write<Attempt>(sql`/* claimCharge */
    UPDATE payment_charges AS c SET state = 'uncertain', claimed_at = now()
    FROM card_pledges AS p
    JOIN payment_methods AS m USING (owner_user_id, card_id)
    WHERE EXISTS (SELECT 1 FROM view_collectible_charges eligible WHERE eligible.charge_id = c.id)
      AND c.id = ${chargeId} AND c.state = 'ready' AND m.provider = ${paymentProvider()}
      AND (p.owner_user_id, p.petition_id, p.charity_id) = (c.owner_user_id, c.petition_id, c.charity_id)
    RETURNING c.id, m.vault_token, m.provider, p.usd_minor_units::text
  `)
  if (!rows.length) return
  const result = await chargeCard(rows[0])
  if (result.state === 'uncertain') return
  if (result.state === 'settled') {
    await recordSettlement(chargeId, result.reference, rows[0].usd_minor_units)
    return
  }
  if (!('reference' in result)) {
    await recordDecline(chargeId, null)
    return
  }
  await write(sql`/* updateCharge */
    UPDATE payment_charges SET state = 'submitted', provider_reference = ${result.reference}
    WHERE id = ${chargeId} AND state = 'uncertain' AND provider_reference IS NULL
  `)
}

export async function recordDecline(chargeId: string, reference: string | null) {
  await write(sql`/* recordDecline */
    WITH declined AS (
      UPDATE payment_charges SET state = 'declined'
      WHERE id = ${chargeId} AND (
        (state = 'uncertain' AND provider_reference IS NULL AND ${reference}::text IS NULL)
        OR (state = 'submitted' AND provider_reference = ${reference})
      )
      RETURNING id
    )
    INSERT INTO payment_notification_deliveries (charge_id)
    SELECT id FROM declined ORDER BY id ON CONFLICT (charge_id) DO NOTHING
  `)
}

export async function recordSettlement(chargeId: string, reference: string, usdCents: string) {
  if (!reference.trim() || !/^[1-9]\d*$/u.test(usdCents)) throw new Error('Invalid settlement')
  const result = await write(sql`/* recordSettlement */
    WITH matched AS (
      UPDATE payment_charges AS c SET state = 'settled', provider_reference = ${reference}
      FROM card_pledges AS p
      WHERE c.id = ${chargeId} AND c.state IN ('uncertain','submitted','settled')
        AND (c.provider_reference IS NULL OR c.provider_reference = ${reference})
        AND (p.owner_user_id, p.petition_id, p.charity_id) = (c.owner_user_id, c.petition_id, c.charity_id)
        AND p.usd_minor_units = ${usdCents}
      RETURNING c.id, p.usd_minor_units
    ), credited AS (
      INSERT INTO payment_entries (charge_id, kind, usd_minor_units, event_reference)
      SELECT id, 'settlement', usd_minor_units, ${`settlement:${reference}`} FROM matched
      /* deadlock-safe: matched updates one charge by its primary key, so there is one settlement at most. */
      ON CONFLICT (charge_id) WHERE kind = 'settlement' DO NOTHING
      RETURNING charge_id
    ), notified AS (
      INSERT INTO payment_notification_deliveries (charge_id)
      SELECT charge_id FROM credited ORDER BY charge_id ON CONFLICT (charge_id) DO NOTHING
    )
    SELECT id FROM matched
  `)
  if (!result.rowCount) throw new Error('Settlement mismatch')
}
