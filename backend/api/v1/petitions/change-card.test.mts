import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { beginTransaction, write } from '../../../data-stores/psql/index.mts'
import {
  revokeSession,
  startChallenge,
  verifyChallenge,
} from '../../../services/accounts/index.mts'
import { pledgeHistory } from '../../../services/accounts/pledges.mts'
import { paymentAccounting } from '../../../services/payments/accounting.mts'
import { attachCard } from '../../../services/payments/cards.mts'
import { collectionFixture } from '../../../services/payments/collection-fixture.mts'
import { approveCompletion } from '../../../services/petitions/completion.mts'
import { lockPetition } from '../../../services/petitions/lock.mts'
import { pledgeCard } from '../../../services/petitions/pledge.mts'
import { serve } from './listener.mts'

const { owner, charity, other, petition, admin, dispatch } = collectionFixture()

async function signIn() {
  await write(
    sql`/* cardChangeProfile */ INSERT INTO user_profiles (user_id, name) VALUES (${owner}, 'Donor')`,
  )
  const challenge = await startChallenge('payments@example.test', 'Donor', 'en')
  const login = await verifyChallenge(challenge.challengeId, challenge.code)
  if (!login) throw new Error('Expected a verified donor')
  return {
    cookie: `funraise-session=${login.session}`,
    [Symbol.asyncDispose]: () => revokeSession(login.session),
  }
}

test('only a confirmed open pledge moves to the selected default, preserving amount, beneficiary and collection', async () => {
  await using api = await serve(true)
  await using donor = await signIn()
  const { cookie } = donor
  const path = `/petitions/${petition}/change-card`
  const first = await attachCard(owner, 'fake-processor-declined-visa-nonce')
  await pledgeCard(owner, first, petition, charity, 1220)
  await pledgeCard(owner, first, petition, other, 560)
  const before = await paymentAccounting(petition)
  const oldDefault = await attachCard(owner, 'fake-valid-nonce')
  const { pledges } = await pledgeHistory(owner)
  const target = pledges.find(row => row.charityId === charity)
  const second = pledges.find(row => row.charityId === other)
  if (!target || !second) throw new Error('Expected both pledges')
  expect(target.currentCard).toBe(false)
  expect(target.cardChangedAt).toBeNull()
  const cardId = await attachCard(owner, 'fake-valid-nonce')
  const body = { charityId: charity, cardId, revision: target.revision, confirmed: true }
  await api.request(path, 401, '', body)
  await api.request(path, 422, cookie, { ...body, confirmed: false })
  await api.request(path, 422, cookie, { ...body, usdCents: 1 })
  await api.request(path, 422, cookie, { ...body, revision: 'bad' })
  await api.request(path, 409, cookie, { ...body, revision: '1000000000000000' })
  await api.request(path, 409, cookie, { ...body, cardId: oldDefault })
  {
    await using tx = await beginTransaction()
    await lockPetition(tx, petition)
    await api.request(path, 409, cookie, body)
  }
  expect((await pledgeHistory(owner)).pledges).toEqual(pledges)
  await api.request(path, 200, cookie, body)
  await api.request(path, 409, cookie, body)
  const after = (await pledgeHistory(owner)).pledges
  expect(after).toContainEqual({ ...target, currentCard: true, cardChangedAt: expect.any(Date) })
  expect(after).toContainEqual(second)
  expect((await pledgeHistory(owner, undefined, 'previous')).pledges).toEqual([second])
  expect(await paymentAccounting(petition)).toEqual(before)
  await approveCompletion(admin, petition, 'Confirmed')
  await api.request(path, 409, cookie, { ...body, charityId: other, revision: second.revision })
  await dispatch(2)
  const [all, problems, receipts, previous] = await Promise.all([
    pledgeHistory(owner),
    pledgeHistory(owner, undefined, 'problems'),
    pledgeHistory(owner, undefined, 'receipts'),
    pledgeHistory(owner, undefined, 'previous'),
  ])
  expect(problems.pledges.map(item => item.charityId)).toEqual([other])
  expect(receipts.pledges.map(item => item.charityId)).toEqual([charity])
  expect(previous.pledges).toEqual([])
  const collected = all.pledges
  expect(collected).toContainEqual(
    expect.objectContaining({ charityId: charity, pledgedCents: '1220', status: 'settled' }),
  )
  expect(collected).toContainEqual(
    expect.objectContaining({ charityId: other, pledgedCents: '560', status: 'declined' }),
  )
})

test('new promises discard the previous card consent and expired promises reject card changes', async () => {
  await using api = await serve(true)
  await using donor = await signIn()
  const path = `/petitions/${petition}/change-card`
  const first = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, first, petition, charity, 250)
  const original = (await pledgeHistory(owner)).pledges[0]
  const cardId = await attachCard(owner, 'fake-valid-nonce')
  const change = { charityId: charity, cardId, revision: original.revision, confirmed: true }
  await api.request(path, 200, donor.cookie, change)
  const latest = await attachCard(owner, 'fake-valid-nonce')
  const selection = { ...change, cardId: latest }
  try {
    await api.request(`/petitions/${petition}/revoke`, 200, donor.cookie, { charityId: charity })
    await pledgeCard(owner, cardId, petition, charity, 330)
    const fresh = (await pledgeHistory(owner)).pledges[0]
    expect(fresh.cardChangedAt).toBeNull()
    expect(fresh.revision).not.toBe(original.revision)
    await api.request(path, 409, donor.cookie, selection)
    await write(sql`/* expireCardChange */ INSERT INTO petition_deadlines (petition_id, expires_at)
      VALUES (${petition}, statement_timestamp())`)
    await api.request(path, 409, donor.cookie, { ...selection, revision: fresh.revision })
    expect((await pledgeHistory(owner)).pledges[0]).toMatchObject({
      expired: true,
      currentCard: false,
      cardChangedAt: null,
      pledgedCents: '330',
    })
  } finally {
    await write(
      sql`/* clearChangedPledge */ DELETE FROM revoked_pledges WHERE petition_id = ${petition}`,
    )
  }
})
