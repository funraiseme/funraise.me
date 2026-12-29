import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { pruneReadNotifications } from './retention.mts'

test('retention is opt-in, bounded and measured from acknowledgement', async () => {
  const ids = Array.from({ length: 104 }, () => Bun.randomUUIDv7())
  const owner = ids[0]
  await write(sql`/* seedRetentionUsers */
    INSERT INTO users(id) SELECT unnest(${ids}::uuid[])
  `)
  try {
    await write(sql`/* seedRetentionInbox */
      INSERT INTO user_notifications(user_id,actor_user_id,created_at,read_at)
      SELECT ${owner},id,now()-interval '90 days',
        CASE WHEN id=${ids[1]} THEN NULL WHEN id=${ids[2]} THEN now()
        ELSE now()-interval '31 days' END
      FROM users WHERE id = ANY(${ids.slice(1)}::uuid[])
    `)
    expect(await pruneReadNotifications(undefined)).toBe(0)
    await Promise.all(
      ['0', '-1', '0.5', '3651', '30days'].map(invalid =>
        expect(pruneReadNotifications(invalid)).rejects.toThrow('RETENTION_DAYS'),
      ),
    )
    expect(await pruneReadNotifications('30')).toBe(100)
    expect(await pruneReadNotifications('30')).toBe(1)
    expect(await pruneReadNotifications('30')).toBe(0)
    const remaining = await write(sql`/* retainedInbox */
      SELECT actor_user_id FROM user_notifications WHERE user_id=${owner} ORDER BY read_at NULLS FIRST LIMIT 3
    `)
    expect(remaining.rows).toEqual([{ actor_user_id: ids[1] }, { actor_user_id: ids[2] }])
  } finally {
    await write(sql`/* removeRetentionUsers */ DELETE FROM users WHERE id=ANY(${ids}::uuid[])`)
  }
})
