import { createHash, randomBytes, randomInt } from 'node:crypto'
import { TimeUnit } from '@valkey/valkey-glide'
import sql from 'sql-template-strings'
import { beginTransaction, write } from '../../data-stores/psql/index.mts'
import { sessionValkeyClient } from '../../data-stores/valkey/clients.mts'

export type Account = {
  id: string
  name: string
  role: 'member' | 'moderator' | 'staff' | 'admin'
  cardId: string | null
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
  await sessionValkeyClient.set(sessionKey(session), id, {
    expiry: { type: TimeUnit.Seconds, count: 86400 },
  })
  return { account, session }
}

export async function readAccount(id: string) {
  // A suspension or staff role change must affect the next request.
  const result = await write<Account>(sql`/* readAccount */
    SELECT u.id, u.role, p.name, c.card_id AS "cardId"
    FROM users u JOIN user_profiles p ON p.user_id = u.id
    LEFT JOIN user_active_cards c ON c.user_id = u.id
    WHERE u.id = ${id} AND NOT EXISTS (SELECT 1 FROM account_closures WHERE user_id = u.id)
      AND NOT EXISTS (SELECT 1 FROM user_suspensions s WHERE s.user_id = u.id)
  `)
  return result.rows[0] ?? null
}

export async function accountFromSession(token: string | undefined): Promise<Account | null> {
  if (!token || !/^[a-f0-9]{64}$/u.test(token)) return null
  const id = await sessionValkeyClient.get(sessionKey(token))
  return id ? readAccount(id.toString()) : null
}

export async function revokeSession(token: string | undefined) {
  if (token) await sessionValkeyClient.unlink([sessionKey(token)])
}
