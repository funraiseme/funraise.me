import { expect, test } from 'bun:test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createApp } from '@jongleberry/api-server'
import sql from 'sql-template-strings'
import { psql } from '../../../data-stores/psql/index.mts'
import {
  readAccount,
  revokeSession,
  startChallenge,
  verifyChallenge,
} from '../../../services/accounts/index.mts'
import { paymentProvider } from '../../../services/payments/gateway.mts'
import { registerPaymentRoutes } from './index.mts'

test('card routes require a session, store only supported nonces and keep credentials private', async () => {
  const previous = process.env.FUNRAISE_PREVIEW
  process.env.FUNRAISE_PREVIEW = '1'
  if (paymentProvider() !== 'preview') throw new Error('Payment tests require a preview database')
  const challenge = await startChallenge(
    `${Bun.randomUUIDv7()}@example.test`,
    'Test supporter',
    'en',
  )
  const supporter = await verifyChallenge(challenge.challengeId, challenge.code)
  if (!supporter) throw new Error('Test account unavailable')
  const app = createApp()
  registerPaymentRoutes(app)
  await using server = createServer(app.callback())
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('No listener')
    const base = `http://127.0.0.1:${address.port}/api/v1/payments`
    const cookie = `funraise-session=${supporter.session}`
    const post = (path: string, body: object, type = 'application/json') =>
      fetch(base + path, {
        method: 'POST',
        headers: { cookie, 'content-type': type },
        body: JSON.stringify(body),
      })
    expect((await fetch(`${base}/cards`, { method: 'POST' })).status).toBe(401)
    expect((await post('/client-token', {}, 'text/plain')).status).toBe(415)
    expect((await post('/cards', {}, 'text/plain')).status).toBe(415)
    expect((await post('/cards', {})).status).toBe(422)
    expect((await post('/cards', { nonce: 'unknown' })).status).toBe(422)
    const client = await post('/client-token', {})
    expect(await client.json()).toEqual({ clientToken: 'preview-only' })
    expect(client.headers.get('cache-control')).toContain('no-store')
    const expiring = await post('/cards', { nonce: 'fake-expiring-nonce' })
    expect(expiring.ok).toBe(true)
    expect((await readAccount(supporter.account.id))?.cardReminder).toBe(true)
    const saved = await post('/cards', { nonce: 'fake-valid-nonce' })
    const account = await readAccount(supporter.account.id)
    expect(account?.cardId).toBeTruthy()
    expect(account?.cardReminder).toBe(false)
    expect(await saved.json()).toEqual({ cardId: account?.cardId })
    const payments = `${base}/annual?year=2001`
    const grants = `${base}/grants/${supporter.account.id}`
    expect((await fetch(payments)).status).toBe(401)
    const statement = await fetch(payments, { headers: { cookie } })
    expect(statement.headers.get('cache-control')).toBe('private, no-store')
    expect(await statement.json()).toMatchObject({
      scope: 'myPayments',
      testLedger: true,
      taxReceipt: false,
      months: [],
    })
    expect((await fetch(`${base}/annual?year=9999`, { headers: { cookie } })).status).toBe(422)
    expect((await fetch(`${grants}?year=invalid`)).status).toBe(422)
    expect((await fetch(`${grants}?year=2001`)).status).toBe(404)
    expect((await fetch(`${base}/accounting/missing`)).status).toBe(404)
    expect((await fetch(`${base}/accounting/${supporter.account.id}`)).status).toBe(404)
  } finally {
    if (previous === undefined) Reflect.deleteProperty(process.env, 'FUNRAISE_PREVIEW')
    else process.env.FUNRAISE_PREVIEW = previous
    await revokeSession(supporter.session)
    await psql.write(
      sql`/* removeTestCards */ DELETE FROM saved_cards WHERE owner_user_id = ${supporter.account.id}`,
    )
    await psql.write(
      sql`/* removeCardTester */ DELETE FROM users WHERE id = ${supporter.account.id}`,
    )
  }
})
