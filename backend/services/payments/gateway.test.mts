import { refundEvidence } from './refund-evidence.mts'
import { afterEach, expect, spyOn, test } from 'bun:test'
import braintree from 'braintree'
import { chargeCard, clientToken, paymentProvider, vaultCard } from './gateway.mts'
import { PAYMENT_QUEUE, paymentQueueOptions } from '../../queues/payments/config.mts'

const keys = [
  'FUNRAISE_PREVIEW',
  'DATABASE_URL',
  'VALKEY_URL',
  'BRAINTREE_MERCHANT_ID',
  'BRAINTREE_PUBLIC_KEY',
  'BRAINTREE_PRIVATE_KEY',
]
const previous = keys.map(key => ({ key, value: process.env[key] }))
afterEach(() => {
  for (const { key, value } of previous) {
    if (value === undefined) Reflect.deleteProperty(process.env, key)
    else process.env[key] = value
  }
})

test('synthetic charging is unavailable outside a local scratch database', async () => {
  Object.assign(process.env, {
    FUNRAISE_PREVIEW: '1',
    DATABASE_URL: 'postgres://localhost/production',
  })
  expect(() => paymentProvider()).toThrow()
  process.env.DATABASE_URL = 'postgres://db.example/voucha-tmp-remote'
  expect(() => paymentProvider()).toThrow()
  process.env.FUNRAISE_PREVIEW = '0'
  await expect(
    chargeCard({
      provider: 'preview',
      vault_token: 'approved',
      usd_minor_units: '50',
      id: 'example',
    }),
  ).rejects.toThrow()
})

test('queue requires a supported URL and preserves TLS and password credentials', () => {
  Object.assign(process.env, { VALKEY_URL: 'https://localhost', FUNRAISE_PREVIEW: '0' })
  expect(() => paymentQueueOptions(PAYMENT_QUEUE)).toThrow()
  process.env.VALKEY_URL = 'rediss://user:example@localhost:6379'
  expect(paymentQueueOptions(PAYMENT_QUEUE).connection).toMatchObject({
    useTLS: true,
    credentials: { username: 'user', password: 'example' },
  })
})

test('sandbox sends an unscheduled vault payment and waits for settlement verification', async () => {
  Object.assign(process.env, {
    FUNRAISE_PREVIEW: '0',
    BRAINTREE_MERCHANT_ID: '',
    BRAINTREE_PUBLIC_KEY: 'example',
    BRAINTREE_PRIVATE_KEY: 'example',
  })
  await expect(clientToken()).rejects.toThrow()
  process.env.BRAINTREE_MERCHANT_ID = 'example'
  const gateway = new braintree.BraintreeGateway({
    environment: braintree.Environment.Sandbox,
    merchantId: 'example',
    publicKey: 'example',
    privateKey: 'example',
  })
  using generate = spyOn(Object.getPrototypeOf(gateway.clientToken), 'generate')
    .mockResolvedValueOnce({ success: true, clientToken: 'test' })
    .mockResolvedValueOnce({ success: false })
  using create = spyOn(Object.getPrototypeOf(gateway.customer), 'create')
    .mockResolvedValueOnce({
      success: true,
      customer: {
        creditCards: [{ token: 'sandbox-card', expirationMonth: '01', expirationYear: '2031' }],
      },
    })
    .mockResolvedValueOnce({ success: false })
  using sale = spyOn(Object.getPrototypeOf(gateway.transaction), 'sale')
    .mockResolvedValueOnce({ success: true, transaction: { id: 'charge' } })
    .mockResolvedValueOnce({ success: false, transaction: { status: 'processor_declined' } })
    .mockResolvedValueOnce({ success: false })
  expect(await clientToken()).toBe('test')
  await expect(clientToken()).rejects.toThrow()
  expect(await vaultCard('test-nonce')).toEqual({
    provider: 'braintree_sandbox',
    token: 'sandbox-card',
    remindAt: new Date('2030-12-01T00:00:00Z'),
  })
  expect(create).toHaveBeenCalledWith({ paymentMethodNonce: 'test-nonce' })
  await expect(vaultCard('invalid')).rejects.toThrow()
  const attempt = {
    id: 'order',
    provider: 'braintree_sandbox',
    usd_minor_units: '107',
    vault_token: 'sandbox-card',
  } as const
  expect(await chargeCard(attempt)).toEqual({ state: 'submitted', reference: 'charge' })
  expect(sale).toHaveBeenCalledWith({
    paymentMethodToken: 'sandbox-card',
    orderId: 'order',
    amount: '1.07',
    transactionSource: 'unscheduled',
    options: { submitForSettlement: true },
  })
  expect(await chargeCard(attempt)).toEqual({ state: 'declined' })
  expect(await chargeCard(attempt)).toEqual({ state: 'uncertain' })
  sale.mockResolvedValueOnce({
    success: false,
    transaction: { status: 'gateway_rejected', gatewayRejectionReason: 'duplicate' },
  })
  expect(await chargeCard(attempt)).toEqual({ state: 'uncertain' })
  expect(generate).toHaveBeenCalledTimes(2)
})

test('sandbox refunds require a matching settled USD credit linked to the verified sale', async () => {
  Object.assign(process.env, {
    FUNRAISE_PREVIEW: '0',
    BRAINTREE_MERCHANT_ID: 'example',
    BRAINTREE_PUBLIC_KEY: 'example',
    BRAINTREE_PRIVATE_KEY: 'example',
  })
  const gateway = new braintree.BraintreeGateway({
    environment: braintree.Environment.Sandbox,
    merchantId: 'example',
    publicKey: 'example',
    privateKey: 'example',
  })
  const row = { id: 'order', provider_reference: 'sale', usd_minor_units: '500' }
  const parent = {
    id: 'sale',
    orderId: 'order',
    amount: '5.00',
    currencyIsoCode: 'USD',
    type: 'sale',
    status: 'settled',
  }
  const credit = {
    id: 'credit',
    type: 'credit',
    refundedTransactionId: 'sale',
    status: 'settled',
    amount: '3.00',
    currencyIsoCode: 'USD',
  }
  using find = spyOn(Object.getPrototypeOf(gateway.transaction), 'find')
    .mockResolvedValueOnce(parent)
    .mockResolvedValueOnce({ ...parent, orderId: 'other' })
    .mockResolvedValueOnce({ ...parent, refundIds: ['credit', 'credit'] })
    .mockResolvedValueOnce({ ...parent, refundIds: ['credit', 'second'] })
    .mockResolvedValueOnce(credit)
    .mockResolvedValueOnce({ ...credit, id: 'second' })
  expect(await refundEvidence(row)).toEqual([])
  expect(await refundEvidence(row)).toBe('sale')
  expect(await refundEvidence(row)).toBe('credits')
  expect(await refundEvidence(row)).toBe('credits')
  const sale = { ...parent, refundIds: ['credit'] }
  find
    .mockResolvedValueOnce(sale)
    .mockRejectedValueOnce(Object.assign(new Error(), { name: 'notFoundError' }))
  expect(await refundEvidence(row)).toBe('credits')
  find.mockResolvedValueOnce(sale).mockResolvedValueOnce({ ...credit, status: 'settling' })
  expect(await refundEvidence(row)).toEqual([])
  const invalid = [
    { refundedTransactionId: 'wrong' },
    { id: 'other' },
    { type: 'sale' },
    { currencyIsoCode: 'EUR' },
    { amount: '0.00' },
    { amount: '5.01' },
    { amount: '3.001' },
    { status: 'unknown' },
  ]
  for (const change of invalid) {
    find.mockResolvedValueOnce(sale).mockResolvedValueOnce({ ...credit, ...change })
  }
  const checks = invalid.reduce(async (priorCheck, _change) => {
    await priorCheck
    expect(await refundEvidence(row)).toBe('credits')
  }, Promise.resolve())
  await checks
})
