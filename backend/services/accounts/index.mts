import { parseChallenge } from './challenge.mts'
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
  return `funraise:account:v2:${createHash('sha256').update(value).digest('hex')}`
}

export async function startChallenge(email: string, name: string, locale: 'en' | 'es') {
  const { rows } = await write<{ role_version: number }>(sql`/* challengeRoleVersion */
    SELECT v.role_version FROM user_role_versions v JOIN user_emails e ON e.user_id = v.user_id
    WHERE e.address = ${email}
  `)
  const version = rows[0]?.role_version ?? 0
  const code = randomInt(10000000, 100000000).toString()
  const challengeId = randomBytes(24).toString('hex')
  const key = sessionKey(`challenge:${challengeId}:${code}`)
  await sessionValkeyClient.set(key, JSON.stringify({ email, name, locale, version }), {
    expiry: { type: TimeUnit.Seconds, count: 600 },
  })
  return { code, challengeId }
}

async function verifiedAccount(email: string, name: string, locale: string, version: number) {
  await using tx = await beginTransaction()
  const existing = await tx<{
    user_id: string
    role_version: number | null
  }>(sql`/* verifyExistingAddress */
    UPDATE user_emails SET verified_at = now(), locale = ${locale}
    WHERE address = ${email} RETURNING user_id, (SELECT role_version FROM user_role_versions v WHERE v.user_id = user_emails.user_id) AS role_version
  `)
  if ((existing.rows[0]?.role_version ?? 0) !== version) return null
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
  const parsed = parseChallenge(payload.toString())
  if (!parsed) return null
  const { email, name, locale, version } = parsed
  const id = await verifiedAccount(email, name, locale, version)
  if (!id) return null
  const account = await readAccount(id, version)
  if (!account) return null
  const session = randomBytes(32).toString('hex')
  const key = activeKey(id, version)
  const handle = Bun.randomUUIDv7()
  const now = Date.now()
  const create = new Batch(true)
    .zremRangeByScore(key, { value: 0 }, { value: now })
    .zadd(key, { [handle]: now + sessionSeconds * 1000 })
    .expire(key, sessionSeconds)
    .set(sessionKey(session), `${id}:${handle}:${version}`, {
      expiry: { type: TimeUnit.Seconds, count: sessionSeconds },
    })
  await sessionValkeyClient.exec(create, true)
  return { account, session }
}

export async function readAccount(id: string, version?: number) {
  // A suspension or staff role change must affect the next request.
  const result = await write<Account>(sql`/* readAccount */
    SELECT u.id, u.role, p.name, c.card_id AS "cardId",
      COALESCE(m.remind_at <= statement_timestamp(), false) AS "cardReminder"
    FROM users u JOIN user_profiles p ON p.user_id = u.id
    LEFT JOIN user_role_versions v ON v.user_id = u.id
    LEFT JOIN user_active_cards c ON c.user_id = u.id
    LEFT JOIN card_reminders m ON m.owner_user_id=c.user_id AND m.card_id=c.card_id
    WHERE u.id = ${id} AND (${version ?? null}::integer IS NULL OR COALESCE(v.role_version, 0) = ${version ?? null}) AND NOT EXISTS (SELECT 1 FROM account_closures WHERE user_id = u.id)
      AND NOT EXISTS (SELECT 1 FROM user_suspensions s WHERE s.user_id = u.id)
  `)
  return result.rows[0] ?? null
}

function activeKey(id: string, version: number) {
  return `funraise:active:${id}:${version}`
}

// The handle in the account list is unrelated to the secret cookie. Both
// the opaque lookup and the per-user membership must exist to authenticate.
async function sessionInfo(token: string | undefined) {
  if (!token || !/^[a-f0-9]{64}$/u.test(token)) return null
  const value = await sessionValkeyClient.get(sessionKey(token))
  if (!value) return null
  const parts = /^([a-f0-9-]{36}):([a-f0-9-]{36}):(\d{1,10})$/u.exec(value.toString())
  if (!parts) return null
  const [, id, handle, version] = parts
  return { id, handle, version: Number(version) }
}

export async function accountFromSession(token: string | undefined): Promise<Account | null> {
  const info = await sessionInfo(token)
  if (!info) return null
  const expires = await sessionValkeyClient.zscore(activeKey(info.id, info.version), info.handle)
  return expires && expires > Date.now() ? readAccount(info.id, info.version) : null
}

export async function listSessions(id: string, token: string | undefined) {
  const current = await sessionInfo(token)
  if (!current || current.id !== id) return { sessions: [], more: false }
  const rows = await sessionValkeyClient.zrangeWithScores(
    activeKey(id, current.version),
    { start: 0, end: 30 },
    { reverse: true },
  )
  const now = Date.now()
  const active = rows.filter(row => row.score > now)
  return {
    sessions: active.slice(0, 30).map(({ element, score }) => ({
      id: element.toString(),
      current: element.toString() === current.handle,
      expiresAt: new Date(score),
    })),
    more: active.length > 30,
  }
}

export async function endSessions(id: string, handle: string, token: string | undefined) {
  const current = await sessionInfo(token)
  if (!current || current.id !== id) return false
  if (handle === 'all') return sessionValkeyClient.unlink([activeKey(id, current.version)])
  return sessionValkeyClient.zrem(activeKey(id, current.version), [handle])
}

export async function revokeSession(token: string | undefined) {
  if (!token) return
  const info = await sessionInfo(token)
  if (info) await sessionValkeyClient.zrem(activeKey(info.id, info.version), [info.handle])
  await sessionValkeyClient.unlink([sessionKey(token)])
}
