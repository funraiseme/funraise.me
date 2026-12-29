import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { sendMessage } from '../accounts/email.mts'
import { paymentProvider } from './gateway.mts'

type Notice = {
  charge_id: string
  created_at: Date
  attempts: number
  state: 'settled' | 'declined'
  address: string
  locale: 'en' | 'es'
  charity: string
  usd_minor_units: string
}

export function paymentMessage(row: Notice) {
  const { locale, charge_id, created_at } = row
  const settled = row.state === 'settled'
  const digits = row.usd_minor_units.padStart(3, '0')
  const whole = BigInt(digits.slice(0, -2)).toLocaleString(locale)
  const amount = `${whole}${locale === 'es' ? ',' : '.'}${digits.slice(-2)} USD`
  const charity = row.charity.replace(/\s+/gu, ' ')
  const date = created_at.toLocaleDateString(locale, { dateStyle: 'long', timeZone: 'UTC' })
  if (locale === 'es') {
    return {
      subject: settled ? 'Recibo de pago de prueba' : 'Pago de prueba rechazado',
      text: [
        settled
          ? `Funraise recibió el pago de prueba de ${amount} para una subvención a ${charity}. La subvención se registra por separado.`
          : `No se completó el pago de prueba de ${amount} a Funraise para una subvención a ${charity}.`,
        `Fecha de registro (UTC) — ${date}`,
        `Referencia — ${charge_id}`,
        'No se transfirió dinero real. Este mensaje no es un recibo fiscal.',
      ].join('\n'),
    }
  }
  return {
    subject: settled ? 'Sandbox payment receipt' : 'Sandbox payment declined',
    text: [
      settled
        ? `Funraise received your sandbox payment of ${amount} for a grant to ${charity}. The grant is recorded separately.`
        : `Your sandbox payment of ${amount} to Funraise for a grant to ${charity} did not go through.`,
      `Recorded (UTC) — ${date}`,
      `Reference — ${charge_id}`,
      'No real money moved. This message is not a tax receipt.',
    ].join('\n'),
  }
}

async function deliver(row: Notice) {
  try {
    await sendMessage(row.address, paymentMessage(row))
  } catch (err) {
    // Only explicit throttling proves the provider did not accept the message.
    if (
      row.attempts < 5 &&
      err instanceof Error &&
      ['Throttling', 'TooManyRequestsException'].includes(err.name)
    ) {
      const scheduled = await write(sql`/* reschedulePaymentNotice */
        UPDATE payment_notification_deliveries
        SET claimed_at = NULL, next_attempt_at = now() + interval '1 minute' * (2 ^ (attempts - 1))
        WHERE charge_id = ${row.charge_id} AND attempts = ${row.attempts} AND sent_at IS NULL
          AND claimed_at IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM payment_notice_reviews r WHERE r.charge_id = ${row.charge_id} AND r.decision = 'retry')
      `)
      if (scheduled.rowCount) return
    }
    console.error('Payment notification requires review')
    return
  }
  await write(sql`/* acknowledgePaymentNotice */
    UPDATE payment_notification_deliveries SET sent_at = now()
    WHERE charge_id = ${row.charge_id} AND attempts = ${row.attempts} AND sent_at IS NULL AND claimed_at IS NOT NULL
  `)
}

export async function sendPaymentNotices() {
  if (paymentProvider() === 'preview' || !process.env.EMAIL_FROM) return 0
  // lock-reason: prevents: duplicate receipt delivery; writer: another notification worker.
  const { rows } = await write<Notice>(sql`/* claimPaymentNotices */
    WITH ready AS (
      SELECT n.charge_id, CASE WHEN c.state='replaced' THEN 'declined' ELSE c.state END AS state, u.address, u.locale, t.name AS charity, p.usd_minor_units::text AS usd_minor_units
      FROM payment_notification_deliveries AS n
      JOIN payment_charges AS c ON c.id = n.charge_id
      JOIN card_pledges AS p USING (owner_user_id, petition_id, charity_id)
      JOIN payment_methods AS m USING (owner_user_id, card_id)
      JOIN user_emails AS u ON u.user_id = c.owner_user_id
      JOIN topics AS t ON t.id = c.charity_id
      WHERE n.claimed_at IS NULL AND n.next_attempt_at <= now()
        AND c.state IN ('settled', 'declined', 'replaced') AND m.provider = 'braintree_sandbox'
      ORDER BY n.next_attempt_at, n.charge_id LIMIT 4 FOR UPDATE OF n SKIP LOCKED
    )
    UPDATE payment_notification_deliveries AS n SET claimed_at = now(), attempts = attempts + 1
    FROM ready WHERE ready.charge_id = n.charge_id
    RETURNING n.created_at, n.attempts, ready.*
  `)
  const results = await Promise.allSettled(rows.map(deliver))
  if (results.some(result => result.status === 'rejected'))
    throw new Error('Payment notice tracking failed')
  return rows.length
}
