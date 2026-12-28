import type { Database } from 'bun:sqlite'

type Receipt = {
  asset: string
  quantity: string
  usd_cents: bigint
  valuation_cents: bigint
  valuation_source: string
  received_at: string
}

export function depositReceipt(db: Database, ownerId: string, depositId: string, locale: 'en' | 'es') {
  const entry = db.query<Receipt, [string, string]>(`
    SELECT asset, quantity, usd_cents, valuation_cents, valuation_source, received_at FROM deposits
    WHERE owner_id = ? AND deposit_id = ?
  `).safeIntegers(true).get(ownerId, depositId)
  if (!entry) throw new Error('Deposit unavailable')
  const currency = new Intl.NumberFormat(locale, {
    style: 'currency', currency: 'USD', currencyDisplay: 'code',
  })
  const format = (cents: bigint) => currency.formatToParts(cents / 100n)
    .map(part => part.type === "fraction" ? String(cents % 100n).padStart(2, "0") : part.value).join("")
  const credited = format(entry.usd_cents)
  const estimate = format(entry.valuation_cents)
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: 'long', timeStyle: 'long', timeZone: 'UTC',
  }).format(new Date(entry.received_at))
  const deposit = `${entry.quantity} ${entry.asset}`
  if (locale === 'es') {
    return {
      subject: 'Recibo de depósito',
      text: `Recibimos ${deposit} el ${date}. Valor estimado al depositar (${entry.valuation_source}): ${estimate}. Saldo abonado: ${credited}. Referencia: ${depositId}. Solo puedes usar el saldo para apoyar peticiones. No se puede retirar.`,
    }
  }
  return {
    subject: 'Deposit receipt',
    text: `We received ${deposit} on ${date}. Estimated value at deposit (${entry.valuation_source}): ${estimate}. Credited: ${credited}. Reference: ${depositId}. You can use the balance only for petition pledges. You cannot withdraw it.`,
  }
}
