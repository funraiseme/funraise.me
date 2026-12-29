import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { replyToPost } from '../social/publish.mts'
import { deletionMessage } from './deletion-code.mts'
import { expect, test } from 'bun:test'
import { closeAccount } from './closure.mts'
import { exportAccount } from './export.mts'
import { paymentAccounting } from '../payments/accounting.mts'
import { attachCard } from '../payments/cards.mts'
import { collectionFixture } from '../payments/collection-fixture.mts'
import { approveCompletion } from '../petitions/completion.mts'
import { pledgeCard } from '../petitions/pledge.mts'

const { admin, owner, charity, petition, dispatch, other } = collectionFixture()

test('deletion blocks active obligations and preserves the settled ledger', async () => {
  expect(deletionMessage('12345678', 'en').text).toContain('deletion code is 12345678')
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 550)
  expect(await closeAccount(admin)).toBe(false)
  expect(await closeAccount(owner)).toBe(false)
  await approveCompletion(admin, petition, 'Verified')
  expect(await closeAccount(owner)).toBe(false)
  await dispatch(1)
  const before = await paymentAccounting(petition)
  const personal = await exportAccount(owner)
  expect(personal.records.map(item => item.category)).toEqual(['payment', 'pledge', 'post'])
  expect(JSON.stringify(personal)).not.toContain(card)
  expect(await closeAccount(owner)).toBe(true)
  expect(await closeAccount(owner)).toBe(false)
  expect(await paymentAccounting(petition)).toEqual(before)
  await expect(pledgeCard(owner, card, petition, other, 100)).rejects.toThrow()
  await expect(attachCard(owner, 'fake-valid-nonce')).rejects.toThrow()
})

test('deletion drains multiple inbox pages and later replies cannot refill them', async () => {
  const seed = await write(sql`/* seedClosedInbox */
    WITH details AS (
      INSERT INTO post_details (post_id,topic_id,body) VALUES (${petition},${charity},'Request')
      RETURNING post_id
    ), replies AS (
      INSERT INTO post_replies (post_id,author_user_id,body)
      SELECT post_id, ${admin}, 'Response' FROM details CROSS JOIN generate_series(1,501)
      RETURNING id
    )
    INSERT INTO user_notifications(user_id,actor_user_id,reply_id)
    SELECT ${owner}, ${admin}, id FROM replies
  `)
  expect(seed.rowCount).toBe(501)
  expect(await closeAccount(owner)).toBe(true)
  expect(await replyToPost(admin, petition, 'Follow-up')).not.toBeNull()
  const inbox = await write(sql`/* closedInbox */
    SELECT id FROM user_notifications WHERE user_id=${owner} LIMIT 1
  `)
  expect(inbox.rowCount).toBe(0)
})
