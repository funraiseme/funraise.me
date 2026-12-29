import { expect, test } from 'bun:test'
import { serve } from './account-fixture.mts'
import sql from 'sql-template-strings'
import { psql } from '../../../data-stores/psql/index.mts'
async function signInForPrivacy(api: Awaited<ReturnType<typeof serve>>, email: string) {
  const response = await api.post('challenges', { email, name: 'Reader' })
  const { challengeId, previewCode } = await response.json()
  const login = await api.post('sessions', { challengeId, code: previewCode })
  const { user } = await login.json()
  if (typeof user.id !== 'string') throw new Error('Expected a verified member')
  return { id: user.id, cookie: login.headers.get('set-cookie')?.split(';')[0] ?? '' }
}

test('sessions can be ended individually or together without affecting another account', async () => {
  await using api = await serve(true, false)
  const email = `${Bun.randomUUIDv7()}@example.test`
  const first = await signInForPrivacy(api, email)
  const second = await signInForPrivacy(api, email)
  const other = await signInForPrivacy(api, `${Bun.randomUUIDv7()}@example.test`)
  const base = `${api.origin}/api/v1/me`
  const list = (cookie: string) => fetch(`${base}/sessions`, { headers: { cookie } })
  const end = (cookie: string, id: string, confirm = true) =>
    fetch(`${base}/end-sessions`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ id, confirm }),
    })
  try {
    const response = await list(first.cookie)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const data = await response.json()
    expect(data.sessions).toHaveLength(2)
    expect(JSON.stringify(data)).not.toContain(first.cookie.split('=')[1])
    const target = data.sessions.find((row: { current: boolean }) => !row.current).id
    expect((await end(other.cookie, target)).status).toBe(404)
    expect((await end(first.cookie, 'all', false)).status).toBe(422)
    expect((await list(second.cookie)).status).toBe(200)
    expect((await end(first.cookie, target)).status).toBe(200)
    expect((await list(second.cookie)).status).toBe(401)
    const third = await signInForPrivacy(api, email)
    expect((await end(first.cookie, 'all')).status).toBe(200)
    expect((await list(first.cookie)).status).toBe(401)
    expect((await list(third.cookie)).status).toBe(401)
    expect((await list(other.cookie)).status).toBe(200)
  } finally {
    await psql.write(
      sql`/* removeSessionAccounts */ DELETE FROM users WHERE id IN (${first.id},${other.id})`,
    )
  }
})

test('private export pages, inbox retention and single-session deletion use the authenticated identity', async () => {
  await using api = await serve(true, false)
  const email = `${Bun.randomUUIDv7()}@example.test`
  const first = await signInForPrivacy(api, email)
  const second = await signInForPrivacy(api, email)
  const other = await signInForPrivacy(api, `${Bun.randomUUIDv7()}@example.test`)
  const base = `${api.origin}/api/v1/me`
  function request(path: string, cookie: string, data?: object) {
    return fetch(base + path, {
      method: data ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', cookie },
      body: data && JSON.stringify(data),
    })
  }
  try {
    expect((await request('/export', '')).status).toBe(401)
    expect((await request('/export?cursor=bad', first.cookie)).status).toBe(422)
    expect((await request('/clear-inbox', first.cookie, { confirm: false })).status).toBe(422)
    expect((await request('/delete', first.cookie, {})).status).toBe(422)
    const inserted = await psql.write(sql`/* seedPrivacyExport */
      WITH notices AS (
        INSERT INTO user_notifications(user_id,actor_user_id)
        VALUES (${first.id},${other.id}),(${other.id},${first.id})
      )
      INSERT INTO posts(author_user_id,title,type)
      SELECT ${first.id},'A personal post','discussion' FROM generate_series(1,100)
    `)
    expect(inserted.rowCount).toBe(100)
    expect((await request('/clear-inbox', first.cookie, { confirm: true })).status).toBe(200)
    const inbox = await psql.write(sql`/* retainedInbox */
      SELECT user_id FROM user_notifications WHERE user_id IN (${first.id},${other.id}) LIMIT 2
    `)
    expect(inbox.rows).toEqual([{ user_id: other.id }])
    const result = await request('/export', first.cookie)
    expect(result.headers.get('Cache-Control')).toBe('private, no-store')
    const { records, nextCursor } = await result.json()
    expect(records).toHaveLength(100)
    expect(records[0]).toMatchObject({ category: 'account', fields: { name: 'Reader', email } })
    expect(JSON.stringify(records)).not.toContain(other.id)
    const last = await request(`/export?cursor=${encodeURIComponent(nextCursor)}`, first.cookie)
    expect(await last.json()).toMatchObject({ nextCursor: null, records: [{ category: 'post' }] })
    const challenge = await request('/deletion-code', first.cookie, {})
    const { challengeId, previewCode } = await challenge.json()
    const confirm = { challengeId, code: previewCode, confirm: true }
    expect((await request('/delete', second.cookie, confirm)).status).toBe(403)
    expect((await request('/delete', first.cookie, confirm)).status).toBe(200)
    expect((await request('/export', first.cookie)).status).toBe(401)
    expect((await request('/export', second.cookie)).status).toBe(401)
    expect((await request('/export', other.cookie)).status).toBe(200)
    const replaced = await signInForPrivacy(api, email)
    expect(replaced.id).not.toBe(first.id)
    await api.post('logout', {}, { cookie: replaced.cookie })
    await psql.write(sql`/* removeReplacement */ DELETE FROM users WHERE id=${replaced.id}`)
  } finally {
    await Promise.all([second, other].map(user => api.post('logout', {}, { cookie: user.cookie })))
    await psql.write(sql`/* clearPrivacyExport */
      WITH removed AS (DELETE FROM posts WHERE author_user_id=${first.id})
      DELETE FROM users WHERE id IN (${first.id},${other.id})`)
  }
})
