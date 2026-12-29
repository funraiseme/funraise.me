import { createHash, randomBytes, randomInt } from 'node:crypto'
import { Batch, TimeUnit } from '@valkey/valkey-glide'
import sql from 'sql-template-strings'
import { beginTransaction, write } from '../../data-stores/psql/index.mts'
import { sessionValkeyClient } from '../../data-stores/valkey/clients.mts'

const sessionSeconds = 86400

export type Account = {
  id: string
  name: string
  role: 'member' | 'moderator' | 'staff' | 'admin'
  cardId: string | null
  cardReminder: boolean
}

function sessionKey(value: string) {
  return `funraise:account:${createHash('sha256').update(value).digest('hex')}`
}

export async function startChallenge(email: string, name: string, locale: 'en' | 'es') {
  const code = randomInt(10000000, 100000000).toString()
  const challengeId = randomBytes(24).toString('hex')
  const key = sessionKey(`challenge:${challengeId}:${code}`)
  await sessionValkeyClient.set(key, JSON.stringify({ email, name, locale }), {
    expiry: { type: TimeUnit.Seconds, count: 600 },
  })
  return { code, challengeId }
}

async function verifiedAccount(email: string, name: string, locale: string) {
  await using tx = await beginTransaction()
  const existing = await tx<{ user_id: string }>(sql`/* verifyExistingAddress */
    UPDATE user_emails SET verified_at = now(), locale = ${locale}
    WHERE address = ${email} RETURNING user_id
  `)
  let id = existing.rows[0]?.user_id
  if (!id) {
    const created = await tx<{ user_id: string }>(sql`/* createVerifiedAccount */
      WITH account AS (INSERT INTO users DEFAULT VALUES RETURNING id),
      profile AS (INSERT INTO user_profiles (user_id, name) SELECT id, ${name} FROM account)
      INSERT INTO user_emails (user_id, address, locale)
      SELECT id, ${email}, ${locale} FROM account RETURNING user_id
    `)
    id = created.rows[0].user_id
  }
  await tx.commit()
  return id
}

export async function verifyChallenge(challengeId: string, code: string) {
  const payload = await sessionValkeyClient.getdel(sessionKey(`challenge:${challengeId}:${code}`))
  if (!payload) return null
  const challenge: unknown = JSON.parse(payload.toString())
  if (
    !challenge ||
    typeof challenge !== 'object' ||
    !('email' in challenge) ||
    !('name' in challenge) ||
    !('locale' in challenge)
  )
    return null
  const { email, name, locale } = challenge
  if (typeof email !== 'string' || typeof name !== 'string' || (locale !== 'en' && locale !== 'es'))
    return null
  const id = await verifiedAccount(email, name, locale)
  const account = await readAccount(id)
  if (!account) return null
  const session = randomBytes(32).toString('hex')
  const key = activeKey(id)
  const handle = Bun.randomUUIDv7()
  const now = Date.now()
  const create = new Batch(true)
    .zremRangeByScore(key, { value: 0 }, { value: now })
    .zadd(key, { [handle]: now + sessionSeconds * 1000 })
    .expire(key, sessionSeconds)
    .set(sessionKey(session), `${id}:${handle}`, {
      expiry: { type: TimeUnit.Seconds, count: sessionSeconds },
    })
  await sessionValkeyClient.exec(create, true)
  return { account, session }
}

export async function readAccount(id: string) {
  // A suspension or staff role change must affect the next request.
  const result = await write<Account>(sql`/* readAccount */
    SELECT u.id, u.role, p.name, c.card_id AS "cardId",
      COALESCE(m.remind_at <= statement_timestamp(), false) AS "cardReminder"
    FROM users u JOIN user_profiles p ON p.user_id = u.id
    LEFT JOIN user_active_cards c ON c.user_id = u.id
    LEFT JOIN card_reminders m ON m.owner_user_id=c.user_id AND m.card_id=c.card_id
    WHERE u.id = ${id} AND NOT EXISTS (SELECT 1 FROM account_closures WHERE user_id = u.id)
      AND NOT EXISTS (SELECT 1 FROM user_suspensions s WHERE s.user_id = u.id)
  `)
  return result.rows[0] ?? null
}

function activeKey(id: string) {
  return `funraise:active:${id}`
}

// The handle in the account list is unrelated to the secret cookie. Both
// the opaque lookup and the per-user membership must exist to authenticate.
async function sessionInfo(token: string | undefined) {
  if (!token || !/^[a-f0-9]{64}$/u.test(token)) return null
  const value = await sessionValkeyClient.get(sessionKey(token))
  if (!value) return null
  const [id, handle] = value.toString().split(':')
  return id && handle ? { id, handle } : null
}

export async function accountFromSession(token: string | undefined): Promise<Account | null> {
  const info = await sessionInfo(token)
  if (!info) return null
  const expires = await sessionValkeyClient.zscore(activeKey(info.id), info.handle)
  return expires && expires > Date.now() ? readAccount(info.id) : null
}

export async function listSessions(id: string, token: string | undefined) {
  const current = await sessionInfo(token)
  const rows = await sessionValkeyClient.zrangeWithScores(
    activeKey(id),
    { start: 0, end: 30 },
    { reverse: true },
  )
  const now = Date.now()
  const active = rows.filter(row => row.score > now)
  return {
    sessions: active.slice(0, 30).map(({ element, score }) => ({
      id: element.toString(),
      current: element.toString() === current?.handle,
      expiresAt: new Date(score),
    })),
    more: active.length > 30,
  }
}

export async function endSessions(id: string, handle: string) {
  if (handle === 'all') return sessionValkeyClient.unlink([activeKey(id)])
  return sessionValkeyClient.zrem(activeKey(id), [handle])
}

export async function revokeSession(token: string | undefined) {
  if (!token) return
  const info = await sessionInfo(token)
  if (info) await endSessions(info.id, info.handle)
  await sessionValkeyClient.unlink([sessionKey(token)])
}
