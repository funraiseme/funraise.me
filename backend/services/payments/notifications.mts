import sql from 'sql-template-strings'
import { psql } from '../../data-stores/psql/index.mts'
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
  usd_cents: string
}

export function paymentMessage(row: Notice) {
  const { locale, charge_id, created_at } = row
  const settled = row.state === 'settled'
  const digits = row.usd_cents.padStart(3, '0')
  const whole = BigInt(digits.slice(0, -2)).toLocaleString(locale)
  const amount = `${whole}${locale === 'es' ? ',' : '.'}${digits.slice(-2)} USD`
  const charity = row.charity.replace(/\s+/gu, ' ')
  const date = created_at.toLocaleDateString(locale, { dateStyle: 'long', timeZone: 'UTC' })
  if (locale === 'es') {
    return {
      subject: settled ? 'Recibo de pago de prueba' : 'Pago de prueba rechazado',
      text: [
        settled ? `Se completó el pago de prueba de ${amount} para ${charity}.`
          : `No se completó el pago de prueba de ${amount} para ${charity}.`,
        `Fecha de registro (UTC) — ${date}`,
        `Referencia — ${charge_id}`,
        'No se transfirió dinero real. Este mensaje no es un recibo fiscal.',
      ].join('\n'),
    }
  }
  return {
    subject: settled ? 'Sandbox payment receipt' : 'Sandbox payment declined',
    text: [
      settled ? `Your sandbox payment of ${amount} for ${charity} settled.`
        : `Your sandbox payment of ${amount} for ${charity} did not go through.`,
      `Recorded (UTC) — ${date}`,
      `Reference — ${charge_id}`,
      'No real money moved. This message is not a tax receipt.',
    ].join('\n'),
  }
}

async function deliver(row: Notice) {
  try {
    await sendMessage(row.address, paymentMessage(row))
  } catch (error) {
    // Only explicit throttling proves the provider did not accept the message.
    if (row.attempts < 5 && error instanceof Error && ['Throttling', 'TooManyRequestsException'].includes(error.name)) {
      await psql.write(sql`/* reschedulePaymentNotice */
        UPDATE payment_notification_outbox
        SET claimed_at = NULL, next_attempt_at = now() + interval '1 minute' * (2 ^ (attempts - 1))
        WHERE charge_id = ${row.charge_id} AND attempts = ${row.attempts} AND sent_at IS NULL
      `)
      return
    }
    console.error('Payment notification requires review')
    return
  }
  await psql.write(sql`/* acknowledgePaymentNotice */
    UPDATE payment_notification_outbox SET sent_at = now()
    WHERE charge_id = ${row.charge_id} AND attempts = ${row.attempts} AND sent_at IS NULL
  `)
}

export async function sendPaymentNotices() {
  if (paymentProvider() === 'preview' || !process.env.EMAIL_FROM) return 0
  // lock-reason: Multiple workers claim disjoint pending messages before calling SES.
  const { rows } = await psql.write<Notice>(sql`/* claimPaymentNotices */
    WITH ready AS (
      SELECT n.charge_id, c.state, u.address, u.locale, t.name AS charity, p.usd_cents::text AS usd_cents
      FROM payment_notification_outbox AS n
      JOIN payment_charges AS c ON c.id = n.charge_id
      JOIN card_pledges AS p USING (owner_id, petition_id, charity_id)
      JOIN payment_methods AS m USING (owner_id, card_id)
      JOIN user_emails AS u ON u.user_id = c.owner_id
      JOIN topics AS t ON t.id = c.charity_id
      WHERE n.claimed_at IS NULL AND n.next_attempt_at <= now()
        AND c.state IN ('settled', 'declined') AND m.provider = 'braintree_sandbox'
      ORDER BY n.next_attempt_at, n.charge_id LIMIT 4 FOR UPDATE OF n SKIP LOCKED
    )
    UPDATE payment_notification_outbox AS n SET claimed_at = now(), attempts = attempts + 1
    FROM ready WHERE ready.charge_id = n.charge_id
    RETURNING n.created_at, n.attempts, ready.*
  `)
  const results = await Promise.allSettled(rows.map(deliver))
  if (results.some(result => result.status === 'rejected')) throw new Error('Payment notice tracking failed')
  return rows.length
}
