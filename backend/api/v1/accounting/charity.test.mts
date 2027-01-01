import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../../../data-stores/psql/index.mts'
import { collectionFixture } from '../../../services/payments/collection-fixture.mts'
import { currentMonth } from '../../../services/payments/monthly.mts'
import { attachCard } from '../../../services/payments/cards.mts'
import { recordDeduction } from '../../../services/payments/import.mts'
import { pledgeCard } from '../../../services/petitions/pledge.mts'
import { approveCompletion, requestCollection } from '../../../services/petitions/completion.mts'
import { reportContent, resolveReport } from '../../../services/social/moderation.mts'
import { publishPost } from '../../../services/social/publish.mts'
import { serve } from '../petitions/listener.mts'

const {
  admin,
  owner,
  charity,
  other,
  petition,
  dispatch,
  findCharge,
  approvedGrant,
  file,
  cleanPetition,
} = collectionFixture()
const route = `/accounting/charities/${charity}`

async function hide(id: string) {
  const report = await reportContent(admin, id, null, 'Moderator evidence')
  if (!report) throw new Error('Expected a report')
  expect(await resolveReport(admin, report.id, 'hide')).toBe(true)
}

async function cleanPost(id: string) {
  await write(sql`/* clearBeneficiaryReport */
    WITH restored AS (DELETE FROM hidden_posts WHERE post_id = ${id})
    DELETE FROM content_reports WHERE post_id = ${id}
  `)
  await cleanPetition(id)
}

test('public reports separate beneficiaries, grants and all-time totals from the active page', async () => {
  await using server = await serve(true)
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 1000)
  await pledgeCard(owner, card, petition, other, 2000)
  await approveCompletion(admin, petition, 'Verified')
  await dispatch(2)
  const chargeId = await findCharge()
  const grantId = await approvedGrant(chargeId, 300, 'private-transfer')
  await recordDeduction(
    admin,
    file(
      { chargeId, kind: 'payout', usdCents: 300, grantId, eventReference: 'private-transfer' },
      { chargeId, kind: 'fee', usdCents: 25, eventReference: 'private-fee' },
    ),
  )
  const monthly = `/accounting/months/${currentMonth()}/charities`
  await server.request('/accounting/months/2100-01/charities', 422)
  await server.request(`${monthly}?cursor=bad`, 422)
  const publicRows = await (await server.request(monthly, 200)).json()
  expect(publicRows.charities).toMatchObject([
    { charityId: other, settledCents: '2000', closingCents: '2000' },
    { charityId: charity, settledCents: '1000', payoutsCents: '300', closingCents: '675' },
  ])
  for (const privateValue of [chargeId, grantId, owner, card, 'private-', 'bank-check'])
    expect(JSON.stringify(publicRows)).not.toContain(privateValue)
  const olderBalances = await (await server.request(`${monthly}?cursor=${other}`, 200)).json()
  expect(olderBalances.charities).toEqual([publicRows.charities[1]])
  const next = await publishPost(owner, {
    type: 'petition',
    title: 'Water for all',
    topicId: other,
    body: 'Invite everyone.',
    expiresAt: null,
    charityIds: [charity],
  })
  if (!next) throw new Error('Missing petition')
  try {
    await pledgeCard(owner, card, next.id, charity, 450)
    const report = await (await server.request(route, 200)).json()
    expect(report).toMatchObject({
      charityId: charity,
      charityName: 'Water',
      currency: 'USD',
      activeCount: 1,
      petitionCount: 2,
      nextCursor: null,
      totals: {
        pledgedCents: '1450',
        settledCents: '1000',
        payoutsCents: '300',
        feesCents: '25',
        balanceCents: '675',
      },
    })
    for (const privateValue of [chargeId, grantId, owner, card, 'private-', other])
      expect(JSON.stringify(report)).not.toContain(privateValue)
    const active = await (await server.request(`${route}?active=true`, 200)).json()
    expect(active.totals).toEqual(report.totals)
    expect(active.petitions).toMatchObject([
      { id: next.id, title: 'Water for all', active: true, pledgedCents: '450' },
    ])
    const older = await (await server.request(`${route}?cursor=${next.id}`, 200)).json()
    expect(older.petitions).toMatchObject([
      { id: petition, active: false, payoutsCents: '300', balanceCents: '675' },
    ])
    await write(
      sql`/* suspendReportBeneficiary */ DELETE FROM verified_charities WHERE charity_id = ${charity}`,
    )
    const suspended = await (await server.request(`${route}?active=true`, 200)).json()
    expect(suspended.activeCount).toBe(0)
    expect(suspended.petitions).toEqual([])
    expect(suspended.totals).toEqual(report.totals)
    await hide(next.id)
    const hidden = await (await server.request(route, 200)).json()
    expect(hidden.totals).toEqual(report.totals)
    expect(hidden.petitions[0]).toMatchObject({
      id: next.id,
      title: null,
      active: false,
      pledgedCents: '450',
    })
    expect(JSON.stringify(hidden)).not.toContain('Water for all')
  } finally {
    await cleanPost(next.id)
  }
})

test('only charity topics have reports, including empty and reviewed beneficiaries', async () => {
  await using server = await serve(true)
  await server.request(`/accounting/charities/${petition}`, 404)
  await server.request('/accounting/charities/no', 422)
  await server.request(`${route}?active=any`, 422)
  await server.request(`${route}?cursor=bad`, 422)
  const review = await publishPost(owner, {
    type: 'review',
    topicId: charity,
    title: 'Community',
    body: 'Reliable.',
    rating: 4,
  })
  if (!review) throw new Error('Missing review')
  try {
    const response = await server.request(route, 200)
    expect(await response.json()).toMatchObject({
      reviews: 1,
      rating: '4.0',
      totals: { pledgedCents: '0', balanceCents: '0' },
    })
    await hide(review.id)
    expect(await (await server.request(route, 200)).json()).toMatchObject({
      reviews: 0,
      rating: null,
    })
  } finally {
    await cleanPost(review.id)
  }
})

test('only requested commitments are pending before the queue creates charges', async () => {
  await using server = await serve(true)
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 325)
  await approveCompletion(admin, petition, 'Verified')
  const before = await (await server.request(route, 200)).json()
  expect(before.totals.pendingCents).toBe('0')
  await requestCollection(admin, petition)
  const report = await (await server.request(route, 200)).json()
  expect(report.totals).toMatchObject({ pendingCents: '325', balanceCents: '0' })
  expect(report.petitions[0].pendingCents).toBe('325')
})

test('declines and uncertain charges remain separate by beneficiary and never increase grant balances', async () => {
  await using server = await serve(true)
  const first = await attachCard(owner, 'fake-uncertain-nonce')
  await pledgeCard(owner, first, petition, charity, 790)
  const second = await attachCard(owner, 'fake-processor-declined-visa-nonce')
  await pledgeCard(owner, second, petition, other, 310)
  await approveCompletion(admin, petition, 'Verified')
  await dispatch(2)
  await Promise.all(
    [
      [charity, '790', '0'],
      [other, '0', '310'],
    ].map(async ([key, uncertainCents, declinedCents]) => {
      const report = await (await server.request(`/accounting/charities/${key}`, 200)).json()
      const expected = {
        pendingCents: '0',
        uncertainCents,
        declinedCents,
        settledCents: '0',
        balanceCents: '0',
      }
      expect(report.totals).toMatchObject(expected)
      expect(report.petitions[0]).toMatchObject(expected)
    }),
  )
})
