import type { Database } from 'bun:sqlite'

type Pledge = { usd_cents: bigint; charity_id: string; requested_action: string }

export function pledgeConfirmation(db: Database, ownerId: string, petitionId: string, locale: 'en' | 'es') {
  const pledge = db.query<Pledge, [string, string]>(`
    SELECT usd_cents, charity_id, requested_action
    FROM card_pledges JOIN petitions ON petitions.id = card_pledges.petition_id
    WHERE owner_id = ? AND petition_id = ?
  `).safeIntegers(true).get(ownerId, petitionId)
  if (!pledge) throw new Error('Pledge unavailable')
  const amount = new Intl.NumberFormat(locale, {
    style: 'currency', currency: 'USD', currencyDisplay: 'code',
  }).formatToParts(pledge.usd_cents / 100n)
    .map(part => part.type === 'fraction' ? String(pledge.usd_cents % 100n).padStart(2, '0') : part.value)
    .join('')
  if (locale === 'es') {
    return {
      subject: 'Confirmación de tu compromiso',
      text: `Te has comprometido a donar ${amount} a ${pledge.charity_id}. No hemos cobrado nada. Solo cobraremos si se confirma que se cumplió la petición «${pledge.requested_action}».`,
    }
  }
  return {
    subject: 'Your pledge confirmation',
    text: `You pledged ${amount} to ${pledge.charity_id}. We have not charged your card. We’ll only charge it if we verify that the request “${pledge.requested_action}” was fulfilled.`,
  }
}
