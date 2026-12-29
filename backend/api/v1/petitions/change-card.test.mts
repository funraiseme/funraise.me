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
import { editPledge, pledgeCard } from '../../../services/petitions/pledge.mts'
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
  expect(after).toContainEqual({
    ...target,
    revision: expect.any(String),
    currentCard: true,
    cardChangedAt: expect.any(Date),
  })
  expect(after.find(row => row.charityId === charity)?.revision).not.toBe(target.revision)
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
  const retry = `/petitions/${petition}/replace-decline`
  const authorization = {
    charityId: other,
    cardId,
    declinedId: problems.pledges[0].retryChargeId,
    usdCents: 560,
    confirmed: true,
  }
  await api.request(retry, 401, '', authorization)
  await api.request(retry, 422, cookie, { ...authorization, confirmed: false })
  await api.request(retry, 422, cookie, { ...authorization, extra: true })
  await api.request(retry, 409, cookie, { ...authorization, cardId: oldDefault })
  await api.request(retry, 409, cookie, { ...authorization, usdCents: 561 })
  await api.request(retry, 200, cookie, authorization)
  await api.request(retry, 409, cookie, authorization)
  expect((await pledgeHistory(owner, undefined, 'problems')).pledges).toEqual([])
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

test('editing replaces one exact promise atomically and collects only the final version', async () => {
  await using api = await serve(true)
  await using donor = await signIn()
  const { cookie } = donor
  const path = `/petitions/${petition}/edit`
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 500)
  const first = (await pledgeHistory(owner)).pledges[0]
  expect(first.choices.map(row => row.id)).toEqual([other, charity])
  const body = {
    charityId: charity,
    destinationId: other,
    usdCents: 850,
    revision: first.revision,
    confirmed: true,
  }
  await api.request(path, 401, '', body)
  await Promise.all(
    [
      { confirmed: false },
      { revision: 'bogus' },
      { usdCents: -1 },
      { usdCents: 1.25 },
      { cardId: card },
    ].map(change => api.request(path, 422, cookie, { ...body, ...change })),
  )
  await api.request(path, 409, cookie, { ...body, destinationId: charity, usdCents: 500 })
  await api.request(path, 409, cookie, { ...body, destinationId: admin })
  expect((await pledgeHistory(owner)).pledges).toEqual([first])
  {
    await using tx = await beginTransaction()
    await lockPetition(tx, petition)
    await api.request(path, 409, cookie, body)
  }
  try {
    const changes = await Promise.allSettled(
      [700, 800].map(usdCents =>
        editPledge(owner, petition, { ...body, destinationId: charity, usdCents }),
      ),
    )
    expect(changes.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    const edited = (await pledgeHistory(owner)).pledges[0]
    expect(edited.revision).not.toBe(first.revision)
    await api.request(path, 409, cookie, body)
    await api.request(`/petitions/${petition}/revoke`, 409, cookie, {
      charityId: charity,
      revision: first.revision,
    })
    await attachCard(owner, 'fake-processor-declined-visa-nonce')
    await api.request(path, 200, cookie, { ...body, revision: edited.revision })
    const latest = (await pledgeHistory(owner)).pledges
    expect(latest).toMatchObject([{ charityId: other, pledgedCents: '850', currentCard: false }])
    const archived = await write(sql`/* checkReplacedPledges */
      SELECT charity_id,usd_minor_units::text AS cents FROM revoked_pledges
      WHERE petition_id=${petition} ORDER BY revoked_at
    `)
    expect(archived.rows).toEqual([
      { charity_id: charity, cents: '500' },
      { charity_id: charity, cents: edited.pledgedCents },
    ])
    const ledger = await (await api.request(`/accounting/${petition}`, 200)).json()
    expect(ledger).toMatchObject({
      accounting: {
        pledgedCents: '850',
        charities: [
          { charityId: charity, pledgedCents: '0' },
          { charityId: other, pledgedCents: '850' },
        ],
      },
    })
    await approveCompletion(admin, petition, 'Verified')
    await api.request(path, 409, cookie, {
      ...body,
      charityId: other,
      destinationId: charity,
      revision: latest[0].revision,
    })
    await dispatch(1)
    expect((await pledgeHistory(owner, undefined, 'receipts')).pledges).toMatchObject([
      { charityId: other, pledgedCents: '850', status: 'settled', choices: [] },
    ])
  } finally {
    await write(
      sql`/* cleanEditedPledges */ DELETE FROM revoked_pledges WHERE petition_id=${petition}`,
    )
  }
})

test('an occupied beneficiary or expired deadline leaves both pledges intact', async () => {
  await using api = await serve(true)
  await using donor = await signIn()
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 250)
  await pledgeCard(owner, card, petition, other, 500)
  const { pledges } = await pledgeHistory(owner)
  const target = pledges.find(row => row.charityId === charity)
  if (!target) throw new Error('Expected first pledge')
  expect(target.choices.map(choice => choice.id)).toEqual([charity])
  const path = `/petitions/${petition}/edit`
  const edit = {
    charityId: charity,
    destinationId: other,
    revision: target.revision,
    usdCents: 600,
    confirmed: true,
  }
  await api.request(path, 409, donor.cookie, edit)
  expect((await pledgeHistory(owner)).pledges).toEqual(pledges)
  await write(
    sql`/* expireEdit */ INSERT INTO petition_deadlines (petition_id,expires_at) VALUES (${petition},statement_timestamp())`,
  )
  await api.request(path, 409, donor.cookie, { ...edit, destinationId: charity })
  const expired = (await pledgeHistory(owner)).pledges
  expect(expired).toHaveLength(2)
  for (const [index, row] of pledges.entries()) {
    expect(expired[index]).toEqual({
      ...row,
      expired: true,
      expiresAt: expect.any(Date),
      choices: [],
    })
  }
})
