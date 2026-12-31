import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../../../data-stores/psql/index.mts'
import { collectionFixture } from '../../../services/payments/collection-fixture.mts'
import {
  registerStatement,
  reconcileStatements,
} from '../../../services/payments/statement-sweep.mts'
import { publishPost } from '../../../services/social/publish.mts'
import { serve } from '../petitions/listener.mts'

const { admin, owner, other, charity, cleanPetition, file } = collectionFixture()

test('public history pages only this petition’s observations and omits private audit fields', async () => {
  await using server = await serve(true)
  const post = await publishPost(owner, {
    type: 'petition',
    title: 'History test',
    topicId: other,
    body: 'Restore playground.',
    expiresAt: null,
    charityIds: [charity],
  })
  if (!post) throw new Error('Missing petition')
  const path = `/accounting/${post.id}/history`
  try {
    expect(await (await server.request(path, 200)).json()).toStrictEqual({
      items: [],
      nextCursor: null,
      hasNextPage: false,
    })
    await server.request(`${path}?cursor=invalid`, 422)
    await server.request(`/accounting/${charity}/history`, 404)
    const source = new Date('2025-01-01T00:00:00.000Z')
    const bad = file({
      charityId: charity,
      kind: 'fee',
      eventReference: 'adjustment:private',
      usdCents: 1,
    })
    const { digest } = await registerStatement(admin, post.id, bad, source)
    await reconcileStatements(null)
    await write(sql`/* interveningRegistrations */
      INSERT INTO statement_events(record_key,operator_key,statement_sha256,verified_at)
      SELECT ${post.id},${admin},${digest},${source}::timestamptz + n * interval '1 minute'
      FROM generate_series(1,28) n ORDER BY n
    `)
    await registerStatement(admin, post.id, file())
    await reconcileStatements(null)
    const first = await (await server.request(path, 200)).json()
    expect(first.items).toHaveLength(30)
    expect(first.hasNextPage).toBe(true)
    expect(first.nextCursor).toBe(first.items[29].id)
    expect(first.items[0].mismatch).toBe(false)
    await registerStatement(admin, post.id, file())
    const last = await (await server.request(`${path}?cursor=${first.nextCursor}`, 200)).json()
    const expected = {
      id: expect.any(String),
      recordedAt: expect.any(String),
      sourceAt: source.toISOString(),
    }
    expect(last).toStrictEqual({
      items: [
        { ...expected, mismatch: true },
        { ...expected, mismatch: null },
      ],
      nextCursor: null,
      hasNextPage: false,
    })
    for (const value of [admin, owner, digest, 'adjustment:private'])
      expect(JSON.stringify([first, last])).not.toContain(value)
  } finally {
    await cleanPetition(post.id)
  }
  await server.request(path, 404)
})
