import { once } from 'node:events'
import { createServer } from 'node:http'
import { afterAll, beforeAll, expect } from 'bun:test'
import { createApp } from '@jongleberry/api-server'
import sql from 'sql-template-strings'
import { psql } from '../../../data-stores/psql/index.mts'
import {
  revokeSession,
  startChallenge,
  verifyChallenge,
} from '../../../services/accounts/index.mts'
import { createPetition } from '../../../services/petitions/create.mts'
import { registerAdminRoutes } from './index.mts'

async function verifiedUser(name: string) {
  const login = await startChallenge(`${Bun.randomUUIDv7()}@example.test`, name, 'en')
  const result = await verifyChallenge(login.challengeId, login.code)
  if (!result) throw new Error('Test account unavailable')
  return { id: result.account.id, session: result.session }
}

export function adminFixture() {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.startsWith('/voucha-tmp-')) {
    throw new Error('Admin integration tests require a temporary database')
  }

  const app = createApp()
  registerAdminRoutes(app)
  const server = createServer(app.callback())
  const charityId = Bun.randomUUIDv7()
  const petitionId = Bun.randomUUIDv7()
  let base: string

  type Actor = Awaited<ReturnType<typeof verifiedUser>>
  let admin: Actor
  let member: Actor
  let reviewer: Actor
  let limitedAdmin: Actor

  beforeAll(async () => {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing admin listener')
    base = `http://127.0.0.1:${address.port}/api/v1/admin`
    const accounts = await Promise.all([
      verifiedUser('Admin'),
      verifiedUser('Member'),
      verifiedUser('Reviewer'),
      verifiedUser('Limited admin'),
    ])
    ;[admin, member, reviewer, limitedAdmin] = accounts
    await using tx = await psql.beginTransaction()
    const topic = await tx(sql`/* seedAdminCharity */
      WITH staff AS (
        UPDATE users SET role = CASE WHEN id = ${reviewer.id} THEN 'moderator' ELSE 'admin' END::user_roles
        WHERE id IN (${reviewer.id}, ${admin.id}, ${limitedAdmin.id})
      )
      INSERT INTO topics (id, type, name) VALUES (${charityId}, 'charity', 'Education') RETURNING id`)
    expect(topic.rows).toHaveLength(1)
    await createPetition(tx, {
      id: petitionId,
      authorId: member.id,
      title: 'Build a school',
      charityIds: [charityId],
    })
    await tx.commit()
  })

  afterAll(async () => {
    server.close()
    await Promise.all(
      [admin, member, reviewer, limitedAdmin].map(user => revokeSession(user.session)),
    )
    await using tx = await psql.beginTransaction()
    await tx(sql`/* cleanAdminPost */
      WITH outbox AS (
        DELETE FROM collection_requests WHERE petition_id = ${petitionId}
      ), completion AS (
        DELETE FROM petition_completions WHERE petition_id = ${petitionId}
      )
      DELETE FROM posts WHERE id = ${petitionId}`)
    const removed = await tx(sql`/* cleanAdminAccounts */
      WITH verified AS (
        DELETE FROM verified_charities WHERE charity_id = ${charityId}
      ), charity AS (
        DELETE FROM topics WHERE id = ${charityId}
      ), permissions AS (
        UPDATE completion_permissions SET is_enabled = FALSE, updated_by_id = NULL WHERE updated_by_id = ${admin.id}
      ), suspensions AS (
        DELETE FROM user_suspensions WHERE administrator_user_id = ${admin.id}
      )
      DELETE FROM users WHERE id IN (${admin.id}, ${member.id}, ${reviewer.id}, ${limitedAdmin.id}) RETURNING id`)
    expect(removed.rows).toHaveLength(4)
    await tx.commit()
  })

  async function request(path: string, actor: Actor | null, expected: number, data?: object) {
    const result = await fetch(base + path, {
      method: data ? 'POST' : 'GET',
      headers: {
        ...(actor && { cookie: `funraise-session=${actor.session}` }),
        ...(data && { 'content-type': 'application/json' }),
      },
      body: data && JSON.stringify(data),
    })
    expect(result.status, path).toBe(expected)
    return result.ok ? result.json() : null
  }

  return {
    request,
    petitionId,
    charityId,
    actors: () => ({ admin, member, reviewer, limitedAdmin, base }),
  }
}
