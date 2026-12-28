import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'

type Pledge = { usd_minor_units: string; charity_name: string; requested_action: string }

export async function pledgeConfirmation(
  ownerId: string,
  petitionId: string,
  charityId: string,
  locale: 'en' | 'es',
) {
  // A confirmation must see the just-committed pledge even when the replica lags.
  const { rows } = await write<Pledge>(sql`/* pledgeConfirmation */
    SELECT p.usd_minor_units::text AS usd_minor_units, topics.name AS charity_name, posts.title AS requested_action
    FROM card_pledges AS p
    JOIN topics ON topics.id = p.charity_id
    JOIN posts ON posts.id = p.petition_id
    WHERE p.owner_user_id = ${ownerId} AND p.petition_id = ${petitionId} AND p.charity_id = ${charityId}
  `)
  const pledge = rows[0]
  if (!pledge) throw new Error('Pledge unavailable')
  const cents = BigInt(pledge.usd_minor_units)
  const amount = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'USD',
    currencyDisplay: 'code',
  })
    .formatToParts(cents / 100n)
    .map(part => (part.type === 'fraction' ? String(cents % 100n).padStart(2, '0') : part.value))
    .join('')
  if (locale === 'es') {
    return {
      subject: 'Confirmación de tu compromiso',
      text: `Te has comprometido a donar ${amount} a Funraise para una subvención a ${pledge.charity_name}. No hemos cobrado nada. El cobro de prueba solo se simula si se confirma que se cumplió la petición «${pledge.requested_action}».`,
    }
  }
  return {
    subject: 'Your pledge confirmation',
    text: `You pledged ${amount} to Funraise for a grant to ${pledge.charity_name}. We have not charged your card. We’ll only simulate a charge if we verify that the request “${pledge.requested_action}” was fulfilled.`,
  }
}
