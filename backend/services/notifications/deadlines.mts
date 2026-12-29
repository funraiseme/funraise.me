import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { sendMessage } from '../accounts/email.mts'
import { paymentProvider } from '../payments/gateway.mts'

type Notice = {
  user_email_id: string
  post_id: string
  is_expired: boolean
  address: string
  locale: 'en' | 'es'
  title: string
  expires_at: Date
}

function deadlineMessage(row: Notice) {
  const date = row.expires_at.toLocaleString(row.locale, {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'UTC',
  })
  const title = row.title.replace(/\s+/gu, ' ')
  const es = row.locale === 'es'
  if (row.is_expired) {
    return es
      ? {
          subject: 'Petición vencida',
          text: `El plazo para «${title}» venció el ${date} UTC sin aprobación. No se cobrará tu compromiso.`,
        }
      : {
          subject: 'Petition expired',
          text: `The deadline for “${title}” passed on ${date} UTC without approval. Your pledge will not be charged.`,
        }
  }
  return es
    ? {
        subject: 'Se acerca el plazo de una petición',
        text: `El plazo para «${title}» vence el ${date} UTC. Puedes cancelar tu compromiso en tu cuenta antes de la aprobación. El cobro de prueba puede comenzar en cuanto se apruebe la petición.`,
      }
    : {
        subject: 'Petition deadline approaching',
        text: `The deadline for “${title}” is ${date} UTC. You can cancel your pledge from your account before approval. A sandbox charge may follow immediately upon approval.`,
      }
}

async function deliver(row: Notice) {
  const message = deadlineMessage(row)
  const manage =
    row.locale === 'es'
      ? 'Puedes cambiar estos correos en Notificaciones.'
      : 'Manage these emails under Notifications.'
  await sendMessage(row.address, { subject: message.subject, text: `${message.text}\n\n${manage}` })
  return { user_email_id: row.user_email_id, post_id: row.post_id, is_expired: row.is_expired }
}

export async function sendDeadlineNotices() {
  if (paymentProvider() === 'preview' || !process.env.EMAIL_FROM) return 0
  // A committed claim wins across all workers. Optional notices are at-most-once,
  // including if SES accepts a message but the response never reaches us.
  const { rows } = await write<Notice>(sql`/* claimDeadlineNotices */
    WITH eligible AS (
      SELECT DISTINCT d.expires_at, d.petition_id, p.owner_user_id,
        d.expires_at <= statement_timestamp() AS expired
      FROM petition_deadlines d
      JOIN card_pledges p ON p.petition_id = d.petition_id
      JOIN payment_methods m USING (owner_user_id, card_id)
      JOIN notification_preferences n ON n.user_email_id = p.owner_user_id
      WHERE d.expires_at > statement_timestamp() - interval '24 hours'
        AND d.expires_at <= statement_timestamp() + interval '24 hours'
        AND m.provider = 'braintree_sandbox'
        AND CASE WHEN d.expires_at <= statement_timestamp()
          THEN n.expirations_enabled_at < d.expires_at
          ELSE n.reminders_enabled_at IS NOT NULL END
        AND NOT EXISTS (SELECT 1 FROM user_suspensions WHERE user_id = p.owner_user_id)
        AND NOT EXISTS (SELECT 1 FROM hidden_posts WHERE post_id = d.petition_id)
        AND NOT EXISTS (SELECT 1 FROM petition_completions WHERE petition_id = d.petition_id)
        AND NOT EXISTS (SELECT 1 FROM deadline_deliveries a
          WHERE a.user_email_id = p.owner_user_id AND a.post_id = d.petition_id
            AND a.is_expired = (d.expires_at <= statement_timestamp()))
      ORDER BY d.expires_at, d.petition_id, p.owner_user_id LIMIT 4
    ), claimed AS (
      INSERT INTO deadline_deliveries (user_email_id, post_id, is_expired)
      SELECT owner_user_id, petition_id, expired FROM eligible
      ORDER BY owner_user_id, petition_id, expired
      ON CONFLICT (user_email_id, post_id, is_expired) DO NOTHING
      RETURNING user_email_id, post_id, is_expired
    )
    SELECT c.user_email_id, c.post_id, c.is_expired, u.address, u.locale, p.title, d.expires_at
    FROM claimed c JOIN user_emails u ON u.user_id = c.user_email_id
    JOIN posts p ON p.id = c.post_id JOIN petition_deadlines d ON d.petition_id = c.post_id
    LIMIT 4
  `)
  const results = await Promise.allSettled(rows.map(deliver))
  const sent = results.flatMap(result => (result.status === 'fulfilled' ? [result.value] : []))
  if (sent.length !== rows.length) console.error('Deadline email outcome unknown')
  if (sent.length)
    await write(sql`/* acknowledgeDeadlineNotices */
    UPDATE deadline_deliveries AS d SET sent_at = statement_timestamp()
    FROM jsonb_to_recordset(${JSON.stringify(sent)}::jsonb) AS a(user_email_id uuid, post_id uuid, is_expired boolean)
    WHERE d.user_email_id = a.user_email_id AND d.post_id = a.post_id AND d.is_expired = a.is_expired
      AND d.sent_at IS NULL
  `)
  return rows.length
}
