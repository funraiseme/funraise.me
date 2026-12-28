import { afterEach, expect, spyOn, test } from 'bun:test'
import braintree from 'braintree'
import { chargeCard, clientToken, paymentProvider, vaultCard } from './gateway.mts'
import { paymentQueueOptions } from '../../queues/payments/index.mts'

const keys = [
  'FUNRAISE_PREVIEW', 'DATABASE_URL', 'VALKEY_URL',
  'BRAINTREE_MERCHANT_ID', 'BRAINTREE_PUBLIC_KEY', 'BRAINTREE_PRIVATE_KEY',
]
const previous = keys.map(key => ({ key, value: process.env[key] }))
afterEach(() => {
  for (const { key, value } of previous) {
    if (value === undefined) Reflect.deleteProperty(process.env, key)
    else process.env[key] = value
  }
})

test('synthetic charging is unavailable outside a local scratch database', async () => {
  Object.assign(process.env, { FUNRAISE_PREVIEW: '1', DATABASE_URL: 'postgres://localhost/production' })
  expect(() => paymentProvider()).toThrow()
  process.env.DATABASE_URL = 'postgres://db.example/voucha-tmp-remote'
  expect(() => paymentProvider()).toThrow()
  process.env.FUNRAISE_PREVIEW = '0'
  await expect(chargeCard({
    provider: 'preview', vault_token: 'approved', usd_cents: '50', id: 'example',
  })).rejects.toThrow()
})

test('queue requires a supported URL and preserves TLS and password credentials', () => {
  Object.assign(process.env, { VALKEY_URL: 'https://localhost', FUNRAISE_PREVIEW: '0' })
  expect(() => paymentQueueOptions()).toThrow()
  process.env.VALKEY_URL = 'rediss://user:example@localhost:6379'
  expect(paymentQueueOptions().connection).toMatchObject({
    useTLS: true, credentials: { username: 'user', password: 'example' },
  })
})

test('sandbox sends an unscheduled vault payment and waits for settlement verification', async () => {
  Object.assign(process.env, {
    FUNRAISE_PREVIEW: '0', BRAINTREE_MERCHANT_ID: '', BRAINTREE_PUBLIC_KEY: 'example', BRAINTREE_PRIVATE_KEY: 'example',
  })
  await expect(clientToken()).rejects.toThrow()
  process.env.BRAINTREE_MERCHANT_ID = 'example'
  const gateway = new braintree.BraintreeGateway({
    environment: braintree.Environment.Sandbox, merchantId: 'example', publicKey: 'example', privateKey: 'example',
  })
  using generate = spyOn(Object.getPrototypeOf(gateway.clientToken), 'generate')
    .mockResolvedValueOnce({ success: true, clientToken: 'test' })
    .mockResolvedValueOnce({ success: false })
  using create = spyOn(Object.getPrototypeOf(gateway.customer), 'create')
    .mockResolvedValueOnce({ success: true, customer: { creditCards: [{ token: 'sandbox-card' }] } })
    .mockResolvedValueOnce({ success: false })
  using sale = spyOn(Object.getPrototypeOf(gateway.transaction), 'sale')
    .mockResolvedValueOnce({ success: true, transaction: { id: 'charge' } })
    .mockResolvedValueOnce({ success: false, transaction: { status: 'processor_declined' } })
    .mockResolvedValueOnce({ success: false })
  expect(await clientToken()).toBe('test')
  await expect(clientToken()).rejects.toThrow()
  expect(await vaultCard('test-nonce')).toEqual({ provider: 'braintree_sandbox', token: 'sandbox-card' })
  expect(create).toHaveBeenCalledWith({ paymentMethodNonce: 'test-nonce' })
  await expect(vaultCard('invalid')).rejects.toThrow()
  const attempt = { id: 'order', provider: 'braintree_sandbox', usd_cents: '107', vault_token: 'sandbox-card' } as const
  expect(await chargeCard(attempt)).toEqual({ state: 'submitted', reference: 'charge' })
  expect(sale).toHaveBeenCalledWith({
    paymentMethodToken: 'sandbox-card', orderId: 'order', amount: '1.07',
    transactionSource: 'unscheduled', options: { submitForSettlement: true },
  })
  expect(await chargeCard(attempt)).toEqual({ state: 'declined' })
  expect(await chargeCard(attempt)).toEqual({ state: 'uncertain' })
  expect(generate).toHaveBeenCalledTimes(2)
})
