import braintree from 'braintree'

export type Provider = 'preview' | 'braintree_sandbox'

export function paymentProvider(): Provider {
  if (process.env.FUNRAISE_PREVIEW === '1') {
    const database = new URL(process.env.DATABASE_URL ?? '')
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) ||
      !/^\/voucha-tmp-[a-z0-9_-]+$/iu.test(database.pathname) ||
      database.search
    ) {
      throw new Error('Preview payments require a local scratch database')
    }
    return 'preview'
  }
  return 'braintree_sandbox'
}

export function sandbox() {
  const merchantId = process.env.BRAINTREE_MERCHANT_ID
  const publicKey = process.env.BRAINTREE_PUBLIC_KEY
  const privateKey = process.env.BRAINTREE_PRIVATE_KEY
  if (!merchantId || !publicKey || !privateKey) throw new Error('Sandbox unavailable')
  return new braintree.BraintreeGateway({
    environment: braintree.Environment.Sandbox,
    merchantId,
    publicKey,
    privateKey,
  })
}

export async function clientToken() {
  if (paymentProvider() === 'preview') return 'preview-only'
  const result = await sandbox().clientToken.generate({})
  if (!result.success || !result.clientToken) throw new Error('Client token unavailable')
  return result.clientToken
}

export async function vaultCard(nonce: string) {
  const provider = paymentProvider()
  if (provider === 'preview') {
    const cards = new Map([
      ['fake-valid-nonce', 'approved'],
      ['fake-expiring-nonce', 'approved'],
      ['fake-processor-declined-visa-nonce', 'declined'],
      ['fake-uncertain-nonce', 'uncertain'],
    ])
    const token = cards.get(nonce)
    if (!token) throw new Error('Unknown test card')
    return { provider, token, remindAt: nonce === 'fake-expiring-nonce' ? new Date(0) : null }
  }
  const result = await sandbox().customer.create({ paymentMethodNonce: nonce })
  const card = result.success ? result.customer.creditCards?.[0] : undefined
  if (!card?.token) throw new Error('Unable to save card')
  // Show the reminder from the first UTC day of the month before expiry.
  const { expirationMonth, expirationYear } = card
  const remindAt =
    /^(?:0?[1-9]|1[0-2])$/u.test(expirationMonth ?? '') &&
    /^20[0-9]{2}$/u.test(expirationYear ?? '')
      ? new Date(Date.UTC(Number(expirationYear), Number(expirationMonth) - 2, 1))
      : null
  return { provider, token: card.token, remindAt }
}

type Attempt = {
  id: string
  vault_token: string
  usd_minor_units: string
  provider: Provider
}

type Outcome =
  | { state: 'settled' | 'submitted'; reference: string }
  | { state: 'declined' | 'uncertain' }

export async function chargeCard(attempt: Attempt): Promise<Outcome> {
  if (paymentProvider() !== attempt.provider) throw new Error('Payment provider mismatch')
  if (attempt.provider === 'preview') {
    if (attempt.vault_token === 'declined') return { state: 'declined' }
    if (attempt.vault_token !== 'approved') return { state: 'uncertain' }
    return { state: 'settled', reference: `preview-${attempt.id}` }
  }
  const cents = BigInt(attempt.usd_minor_units)
  const result = await sandbox().transaction.sale({
    paymentMethodToken: attempt.vault_token,
    amount: `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`,
    orderId: attempt.id,
    transactionSource: 'unscheduled',
    options: { submitForSettlement: true },
  })
  if (result.success && result.transaction.id)
    return { state: 'submitted', reference: result.transaction.id }
  if (result.transaction?.gatewayRejectionReason === 'duplicate') return { state: 'uncertain' }
  if (['processor_declined', 'gateway_rejected'].includes(result.transaction?.status ?? ''))
    return { state: 'declined' }
  return { state: 'uncertain' }
}

export function matchesSale(
  sale: braintree.Transaction,
  id: string,
  reference: string,
  usdCents: string,
) {
  const cents = BigInt(usdCents)
  const amount = `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`
  return (
    sale.id === reference &&
    sale.orderId === id &&
    sale.type === 'sale' &&
    sale.currencyIsoCode === 'USD' &&
    sale.amount === amount
  )
}

export async function settlementStatus(id: string, reference: string, usdCents: string) {
  const sale = await sandbox().transaction.find(reference)
  return saleStatus(sale, id, reference, usdCents)
}

export function saleStatus(
  sale: braintree.Transaction,
  id: string,
  reference: string,
  usdCents: string,
) {
  if (sale.gatewayRejectionReason === 'duplicate' || !matchesSale(sale, id, reference, usdCents))
    return 'uncertain'
  if (sale.status === 'settled') return 'settled'
  if (
    [
      'processor_declined',
      'settlement_declined',
      'gateway_rejected',
      'voided',
      'authorization_expired',
    ].includes(sale.status)
  )
    return 'declined'
  if (
    ['submitted_for_settlement', 'settling', 'settlement_pending', 'authorized'].includes(
      sale.status,
    )
  ) {
    return 'submitted'
  }
  return 'uncertain'
}
