import type { Locale } from './words'

export function formatUSD(locale: Locale) {
  const dollars = new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' })
  return (cents: string) => {
    const value = BigInt(cents)
    const whole = value < 0n && value > -100n ? -0 : value / 100n
    const fraction = (value < 0n ? -value : value) % 100n
    return dollars
      .formatToParts(whole)
      .map(part => (part.type === 'fraction' ? String(fraction).padStart(2, '0') : part.value))
      .join('')
  }
}

export function parseCents(amount: FormDataEntryValue | null) {
  if (typeof amount !== 'string') return null
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/u.exec(amount.trim())
  if (!match) return null
  const cents = Number(match[1] + (match[2] ?? '').padEnd(2, '0'))
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null
}
