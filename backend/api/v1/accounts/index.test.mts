import { serve } from './account-fixture.mts'
import { limitEmail } from '../../guard.mts'
import { expect, spyOn, test } from 'bun:test'
import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses'
import sql from 'sql-template-strings'
import { psql } from '../../../data-stores/psql/index.mts'
import { sendConfirmation, sendMessage, signInMessage } from '../../../services/accounts/email.mts'
import { createPetition } from '../../../services/petitions/create.mts'
test('image posts need an allowed origin before reaching the route', async () => {
  await using api = await serve(true, true)
  const target = `${api.origin}/api/v1/posts/${Bun.randomUUIDv7()}/image`
  const headers = { 'content-type': 'image/webp' }
  expect((await fetch(target, { method: 'POST', headers })).status).toBe(415)
  const image = await fetch(target, {
    method: 'POST',
    headers: { ...headers, origin: 'http://localhost:3100' },
  })
  expect(image.status).toBe(404)
})

test('request guard checks origin and media type; per-address limits apply before email delivery', async () => {
  await using api = await serve(true, true)
  expect((await fetch(`${api.origin}/health`)).status).toBe(200)
  expect((await api.post('challenges', {}, { origin: 'https://other.example' })).status).toBe(403)
  expect((await api.post('challenges', {}, { 'content-type': 'text/plain' })).status).toBe(415)
  const email = `${Bun.randomUUIDv7()}@example.test`
  await Promise.all(Array.from({ length: 5 }, () => limitEmail(email)))
  const limited = await api.post(
    'challenges',
    { email, name: 'Test' },
    { origin: 'http://127.0.0.1:3100' },
  )
  expect(limited.status).toBe(429)
  expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0)
})

test('preview allows test addresses, consumes a code once and clears both cookies at logout', async () => {
  await using api = await serve(true, false)
  const email = `${Bun.randomUUIDv7()}@example.test`
  expect((await api.post('challenges', {})).status).toBe(422)
  expect((await api.post('challenges', { name: 'Test', email: 'person@example.org' })).status).toBe(
    422,
  )
  expect((await api.post('sessions', {})).status).toBe(422)
  expect(
    (await api.post('challenges', { email: 'name@bad..example.test', name: 'Test' })).status,
  ).toBe(422)
  const result = await api.post('challenges', { email, name: 'Test' })
  const { challengeId, previewCode } = await result.json()
  const login = { challengeId, code: previewCode }
  const signedIn = await api.post('sessions', login)
  const { user } = await signedIn.json()
  try {
    expect(user.name).toBe('Test')
    expect((await api.post('sessions', login)).status).toBe(401)
    const headers = { cookie: signedIn.headers.get('set-cookie')?.split(';')[0] ?? '' }
    const me = `${api.origin}/api/v1/me`
    expect((await (await fetch(me, { headers })).json()).user.id).toBe(user.id)
    expect((await fetch(`${me}/pledges?cursor=invalid`, { headers })).status).toBe(422)
    expect((await fetch(`${me}/pledges?cursor=a&cursor=b`, { headers })).status).toBe(422)
    expect((await fetch(`${me}/pledges?history=unknown`, { headers })).status).toBe(422)
    const withdrawn = `${me}/withdrawn-pledges`
    expect((await fetch(withdrawn)).status).toBe(401)
    expect((await fetch(`${withdrawn}?cursor=invalid`, { headers })).status).toBe(422)
    const archive = await fetch(withdrawn, { headers })
    expect(archive.headers.get('cache-control')).toBe('private, no-store')
    expect(await archive.json()).toEqual({ items: [], nextCursor: null, hasNextPage: false })
    const dashboard = await fetch(`${me}/pledges?history=active&overview=1`, { headers })
    expect(dashboard.headers.get('cache-control')).toContain('no-store')
    expect(await dashboard.json()).toMatchObject({
      pledges: [],
      overview: { active: { count: 0, cents: '0' } },
    })
    expect((await fetch(`${me}/pledges?history=problems`, { headers })).status).toBe(200)
    const cursor = ['1700000000000000', Bun.randomUUIDv7(), Bun.randomUUIDv7()].join('|')
    const page = await fetch(`${me}/pledges?cursor=${encodeURIComponent(cursor)}`, { headers })
    expect(await page.json()).toEqual({ pledges: [], nextCursor: null, hasNextPage: false })
    const logout = await api.post('logout', {}, headers)
    expect(logout.headers.getSetCookie()).toHaveLength(2)
    expect((await (await fetch(me, { headers })).json()).user).toBeNull()
  } finally {
    await psql.write(sql`/* cleanPreviewLogin */ DELETE FROM users WHERE id = ${user.id}`)
  }
})

async function seedConfirmation(ownerId: string, petitionId: string, charityId: string) {
  await using tx = await psql.beginTransaction()
  const cardId = Bun.randomUUIDv7()
  await tx(
    sql`/* seedMailBeneficiary */ INSERT INTO topics (id, type, name) VALUES (${charityId}, 'charity', 'Libraries')`,
  )
  await createPetition(tx, {
    id: petitionId,
    authorId: ownerId,
    title: 'Library week',
    charityIds: [charityId],
  })
  await tx(
    sql`/* seedMailCard */ INSERT INTO saved_cards (owner_user_id, id) VALUES (${ownerId}, ${cardId})`,
  )
  await tx(sql`/* seedMailPledge */ INSERT INTO card_pledges (owner_user_id, card_id, petition_id, charity_id, usd_minor_units)
    VALUES (${ownerId}, ${cardId}, ${petitionId}, ${charityId}, 1750)`)
  await tx.commit()
}

async function cleanConfirmation(email: string, petitionId: string, charityId: string) {
  await using tx = await psql.beginTransaction()
  await tx(sql`/* clearMailPledge */ DELETE FROM card_pledges WHERE petition_id = ${petitionId}`)
  await tx(sql`/* clearMailCard */ DELETE FROM saved_cards WHERE owner_user_id IN
    (SELECT user_id FROM user_emails WHERE address = ${email})`)
  await tx(sql`/* clearMailPost */ DELETE FROM posts WHERE id = ${petitionId}`)
  await tx(sql`/* clearMailTopic */ DELETE FROM topics WHERE id = ${charityId}`)
  await tx(sql`/* clearMailUser */ DELETE FROM users WHERE id IN
    (SELECT user_id FROM user_emails WHERE address = ${email})`)
  await tx.commit()
}

test('non-preview mail uses the verified address and locale and never returns a code in the response', async () => {
  await using api = await serve(false, false)
  const send = spyOn(SESClient.prototype, 'send').mockImplementation(() =>
    Promise.resolve({ MessageId: 'local' }),
  )
  const priorConfiguration = process.env.SES_CONFIGURATION_SET
  const previous = process.env.EMAIL_FROM
  const email = `${Bun.randomUUIDv7()}@example.test`
  const petition = Bun.randomUUIDv7()
  const charity = Bun.randomUUIDv7()
  try {
    Reflect.deleteProperty(process.env, 'EMAIL_FROM')
    await expect(sendMessage(email, signInMessage('12345678', 'en'))).rejects.toThrow()
    process.env.EMAIL_FROM = 'no-reply@example.test'
    Reflect.deleteProperty(process.env, 'SES_CONFIGURATION_SET')
    await expect(sendMessage(email, signInMessage('12345678', 'en'))).rejects.toThrow(
      'SES_CONFIGURATION_SET',
    )
    process.env.SES_CONFIGURATION_SET = 'login-notices'
    const response = await api.post('challenges', { email, name: 'Reader', locale: 'es' })
    const body = await response.json()
    expect(body).not.toHaveProperty('previewCode')
    expect(send).toHaveBeenCalledTimes(1)
    const first = send.mock.calls[0][0]
    if (!(first instanceof SendEmailCommand)) throw new Error('Expected sign-in email')
    expect(first.input.ConfigurationSetName).toBe('login-notices')
    expect(first.input.Destination?.ToAddresses).toEqual([email])
    expect(first.input.Message?.Subject?.Data).toContain('código de acceso')
    const code = first.input.Message?.Body?.Text?.Data?.match(/\d{8}/u)?.[0]
    const signedIn = await api.post('sessions', { challengeId: body.challengeId, code })
    const { user } = await signedIn.json()
    expect(signedIn.headers.get('set-cookie')).toMatch(/; Secure/iu)
    await seedConfirmation(user.id, petition, charity)
    await sendConfirmation(user.id, petition, charity)
    const confirmation = send.mock.calls[1][0]
    if (!(confirmation instanceof SendEmailCommand)) throw new Error('Expected pledge confirmation')
    expect(confirmation.input.Message?.Body?.Text?.Data).toContain('Libraries')
    expect(confirmation.input.Message?.Body?.Text?.Data).toContain('17,50')
    await expect(sendConfirmation(Bun.randomUUIDv7(), petition, charity)).rejects.toThrow()
    const cookie = signedIn.headers.get('set-cookie')?.split(';')[0] ?? ''
    const deletion = await fetch(`${api.origin}/api/v1/me/deletion-code`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: '{}',
    })
    expect(deletion.status).toBe(200)
    const request = await deletion.json()
    expect(request).not.toHaveProperty('previewCode')
    const notice = send.mock.calls[2][0]
    if (!(notice instanceof SendEmailCommand)) throw new Error('Expected deletion code')
    expect(notice.input.Destination?.ToAddresses).toEqual([email])
    expect(notice.input.Message?.Subject?.Data).toContain('eliminación')
    const deletionCode = notice.input.Message?.Body?.Text?.Data?.match(/\d{8}/u)?.[0]
    const denied = await fetch(`${api.origin}/api/v1/me/delete`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ challengeId: request.challengeId, code: deletionCode, confirm: true }),
    })
    expect(denied.status).toBe(409)
    await api.post('logout', {}, { cookie })
  } finally {
    send.mockRestore()
    if (priorConfiguration === undefined)
      Reflect.deleteProperty(process.env, 'SES_CONFIGURATION_SET')
    else process.env.SES_CONFIGURATION_SET = priorConfiguration
    if (previous === undefined) Reflect.deleteProperty(process.env, 'EMAIL_FROM')
    else process.env.EMAIL_FROM = previous
    await cleanConfirmation(email, petition, charity)
  }
})
