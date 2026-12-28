import { createApp } from '@jongleberry/api-server'
import { afterAll, beforeAll, expect } from 'bun:test'
import { once } from 'node:events'
import { createServer } from 'node:http'
import sql from 'sql-template-strings'
import { psql } from '../../../data-stores/psql/index.mts'
import {
  revokeSession,
  startChallenge,
  verifyChallenge,
} from '../../../services/accounts/index.mts'
import { registerMediaRoutes } from '../media/index.mts'
import { registerSocialRoutes } from './index.mts'

async function join(name: string) {
  const challenge = await startChallenge(`${Bun.randomUUIDv7()}@example.test`, name, 'en')
  const result = await verifyChallenge(challenge.challengeId, challenge.code)
  if (!result) throw new Error('Unable to create test user')
  return { id: result.account.id, session: result.session }
}

export function socialFixture() {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.startsWith('/voucha-tmp-')) {
    throw new Error('Social integration tests require a temporary database')
  }

  const app = createApp()
  registerSocialRoutes(app)
  registerMediaRoutes(app, true)
  const server = createServer(app.callback())
  const actors: { id: string; session: string }[] = []
  const topicIds: string[] = []
  let base = ''

  beforeAll(async () => {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('No listener')
    base = `http://127.0.0.1:${address.port}/api/v1`
    actors.push(...(await Promise.all([join('Admin'), join('Author'), join('Reader')])))
    await psql.write(
      sql`/* grantTestRole */ UPDATE users SET role = 'admin' WHERE id = ${actors[0].id}`,
    )
  })

  afterAll(async () => {
    server.close()
    await Promise.all(actors.map(actor => revokeSession(actor.session)))
    const ids = actors.map(actor => actor.id)
    await using tx = await psql.beginTransaction()
    await tx(sql`/* clearSocialPosts */
      WITH reports AS (
        SELECT id FROM content_reports WHERE reporter_user_id = ANY(${ids}::uuid[])
      ), replies AS (
        DELETE FROM hidden_replies WHERE report_id IN (SELECT id FROM reports)
      ), hidden AS (
        DELETE FROM hidden_posts WHERE report_id IN (SELECT id FROM reports)
      ), removed AS (
        DELETE FROM content_reports WHERE id IN (SELECT id FROM reports)
      ), pledges AS (
        DELETE FROM card_pledges WHERE owner_user_id = ANY(${ids}::uuid[])
      ), cards AS (
        DELETE FROM saved_cards WHERE owner_user_id = ANY(${ids}::uuid[])
      )
      DELETE FROM posts WHERE author_user_id = ANY(${ids}::uuid[])
    `)
    const removed = await tx(sql`/* clearSocialAccounts */
      WITH verified AS (
        DELETE FROM verified_charities WHERE charity_id = ANY(${topicIds}::uuid[])
      ), applications AS (
        DELETE FROM charity_applications WHERE charity_id = ANY(${topicIds}::uuid[])
      ), figures AS (
        DELETE FROM public_figures WHERE topic_id = ANY(${topicIds}::uuid[])
      ), removed_topics AS (
        DELETE FROM topics WHERE id = ANY(${topicIds}::uuid[])
      )
      DELETE FROM users WHERE id = ANY(${ids}::uuid[])
    `)
    expect(removed.rowCount).toBe(ids.length)
    await tx.commit()
  })

  async function call(path: string, actor?: number, body?: object, expected = 200) {
    const response = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...(actor !== undefined && { cookie: `funraise-session=${actors[actor].session}` }),
        ...(body && { 'content-type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
    })
    expect(response.status, path).toBe(expected)
    return expected < 400 ? response.json() : null
  }

  async function topic(type: string, name: string) {
    const { id } = await call('/topics', 1, { type, name }, 201)
    topicIds.push(id)
    return id
  }

  const applicationsPath = '/admin/charity-applications'
  const details = {
    legalName: 'Parks Inc.',
    ein: '45-6789012',
    website: 'https://parks.example.test/',
    evidence: 'Private reference',
  }

  async function approveCharity(id: string, ein: string) {
    const submission = await call(`/topics/${id}/applications`, 1, { ...details, ein }, 201)
    await call(`${applicationsPath}/${submission.id}`, 0, { action: 'approve' })
  }

  return {
    actors,
    topicIds,
    call,
    topic,
    applicationsPath,
    details,
    approveCharity,
    getBase: () => base,
  }
}
