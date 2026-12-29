import { SESClient } from '@aws-sdk/client-ses'
import { expect, spyOn, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { attachCard } from '../payments/cards.mts'
import { collectionFixture } from '../payments/collection-fixture.mts'
import { approveCompletion } from '../petitions/completion.mts'
import { pledgeCard } from '../petitions/pledge.mts'
import { sendDeadlineNotices } from './deadlines.mts'
import { setPreferences } from './preferences.mts'

const { admin, owner, charity, other, petition } = collectionFixture()
const both = { reminders: true, expirations: true }

async function prepare() {
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 100)
  await pledgeCard(owner, card, petition, other, 300)
  const ready = await write(sql`/* seedDeadline */
    WITH sandbox AS (
      UPDATE payment_methods SET provider='braintree_sandbox' WHERE owner_user_id=${owner} AND card_id=${card}
    )
    INSERT INTO petition_deadlines (petition_id,expires_at) VALUES (${petition},now()+interval '3 hours')
  `)
  expect(ready.rowCount).toBe(1)
}

async function expire() {
  const changed = await write(sql`/* advanceDeadline */
    WITH consent AS (
      UPDATE notification_preferences SET expirations_enabled_at=now()-interval '2 hours'
      WHERE user_email_id=${owner} AND expirations_enabled_at IS NOT NULL
    )
    UPDATE petition_deadlines SET expires_at=now()-interval '1 hour' WHERE petition_id=${petition}
  `)
  expect(changed.rowCount).toBe(1)
}

test('deadline email is opt-in, deduplicated across charities and workers and absent in preview', async () => {
  using send = spyOn(SESClient.prototype, 'send').mockImplementation(() =>
    Promise.resolve({ MessageId: 'test' }),
  )
  await prepare()
  process.env.FUNRAISE_PREVIEW = '0'
  expect(await sendDeadlineNotices()).toBe(0)
  await setPreferences(owner, both)
  process.env.FUNRAISE_PREVIEW = '1'
  expect(await sendDeadlineNotices()).toBe(0)
  process.env.FUNRAISE_PREVIEW = '0'
  const counts = await Promise.all([sendDeadlineNotices(), sendDeadlineNotices()])
  expect(counts.toSorted((a, b) => a - b)).toEqual([0, 1])
  expect(send).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(send.mock.calls[0])).toContain('Se acerca el plazo')
  await expire()
  expect(await sendDeadlineNotices()).toBe(1)
  expect(JSON.stringify(send.mock.calls[1])).toContain('No se cobrará')
  expect(await sendDeadlineNotices()).toBe(0)
  const receipts = await write(sql`/* deadlineReceiptCount */
    SELECT post_id FROM deadline_deliveries WHERE user_email_id=${owner} AND post_id=${petition} AND sent_at IS NOT NULL
  `)
  expect(receipts.rowCount).toBe(2)
})

test('a failed email is not automatically repeated and approved petitions do not send expiration notices', async () => {
  using send = spyOn(SESClient.prototype, 'send').mockImplementation(() =>
    Promise.reject(new Error('Sensitive provider response')),
  )
  using log = spyOn(console, 'error').mockImplementation(() => {})
  await prepare()
  const email = await write(
    sql`/* englishDeadline */ UPDATE user_emails SET locale='en' WHERE user_id=${owner}`,
  )
  expect(email.rowCount).toBe(1)
  await setPreferences(owner, both)
  process.env.FUNRAISE_PREVIEW = '0'
  expect(await sendDeadlineNotices()).toBe(1)
  expect(JSON.stringify(send.mock.calls[0])).toContain('Petition deadline approaching')
  expect(log.mock.calls).toEqual([['Deadline email outcome unknown']])
  expect(await sendDeadlineNotices()).toBe(0)
  await approveCompletion(admin, petition, 'Verified')
  await expire()
  expect(await sendDeadlineNotices()).toBe(0)
  expect(send).toHaveBeenCalledTimes(1)
})

test('expiration opt-in after the cutoff does not send a retrospective email', async () => {
  using send = spyOn(SESClient.prototype, 'send').mockImplementation(() =>
    Promise.resolve({ MessageId: 'test' }),
  )
  await prepare()
  await expire()
  await setPreferences(owner, both)
  process.env.FUNRAISE_PREVIEW = '0'
  expect(await sendDeadlineNotices()).toBe(0)
  expect(send).not.toHaveBeenCalled()
})

test('expiration-only consent skips the reminder and sends the English expiration message', async () => {
  using send = spyOn(SESClient.prototype, 'send').mockImplementation(() =>
    Promise.resolve({ MessageId: 'test' }),
  )
  await prepare()
  const changed = await write(
    sql`/* englishExpiration */ UPDATE user_emails SET locale='en' WHERE user_id=${owner}`,
  )
  expect(changed.rowCount).toBe(1)
  await setPreferences(owner, { reminders: false, expirations: true })
  process.env.FUNRAISE_PREVIEW = '0'
  expect(await sendDeadlineNotices()).toBe(0)
  await expire()
  expect(await sendDeadlineNotices()).toBe(1)
  expect(JSON.stringify(send.mock.calls[0])).toContain('Your pledge will not be charged.')
})
