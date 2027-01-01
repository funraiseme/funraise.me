import { currentMonth, monthlyAccounting } from '../backend/services/payments/monthly.mts'
import { ledgerIndex } from '../backend/services/petitions/accounting.mts'
import { charityAccounting } from '../backend/services/petitions/charity-accounting.mts'
import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { beginTransaction, write } from '../backend/data-stores/psql/index.mts'
import { creatorResults } from '../backend/services/social/creator.mts'
import { pledgeHistory } from '../backend/services/accounts/pledges.mts'
import { paymentAccounting } from '../backend/services/payments/accounting.mts'
import { attachCard } from '../backend/services/payments/cards.mts'
import { collectPledge } from '../backend/services/payments/charges.mts'
import { createPetition } from '../backend/services/petitions/create.mts'
import { paymentProvider } from '../backend/services/payments/gateway.mts'
import { attestStatement, statementChecks } from '../backend/services/payments/statement-sweep.mts'
import { statementFingerprint } from '../backend/services/payments/statement-stream.mts'
import { approveCompletion, requestCollection } from '../backend/services/petitions/completion.mts'
import { pledgeCard } from '../backend/services/petitions/pledge.mts'

const admin = Bun.randomUUIDv7()
const owner = Bun.randomUUIDv7()
const petition = Bun.randomUUIDv7()
const charity = '019d0300-0000-7000-8000-000000000003'
const other = '019d0300-0000-7000-8000-000000000004'

async function prepareCampaign() {
  if (
    paymentProvider() !== 'preview' ||
    !new URL(process.env.DATABASE_URL ?? '').pathname.startsWith('/voucha-tmp-fr-campaign-')
  )
    throw new Error('Use a fresh voucha-tmp-fr-campaign-* database')
  await using tx = await beginTransaction()
  const empty = await tx(sql`/* checkCampaignIsolation */ SELECT id FROM users LIMIT 1`)
  expect(empty.rows).toEqual([])
  const { rows } = await tx<{ id: string }>(sql`/* prepareCampaign */
    WITH actors AS (INSERT INTO users(id,role) VALUES(${admin},'admin'),(${owner},'member')),
    beneficiaries AS (INSERT INTO topics(id,type,name) VALUES(${charity},'charity','Water'),(${other},'charity','Shelter') RETURNING id),
    verified AS (INSERT INTO verified_charities(charity_id,verified_by_id) SELECT id,${admin} FROM beneficiaries)
    INSERT INTO users(id,role) SELECT uuidv7(),'member' FROM generate_series(1,49999) RETURNING id
  `)
  await createPetition(tx, {
    id: petition,
    authorId: owner,
    title: 'Large preview campaign',
    charityIds: [charity, other],
  })
  await tx(sql`/* publishCampaign */
    INSERT INTO post_details(post_id,topic_id,body) VALUES (${petition},${charity},'Supply clean water')
  `)
  await tx.commit()
  return rows.map(row => row.id)
}

async function seedCampaign(donors: string[]) {
  const cards = await write(sql`/* seedCampaignPledges */
    WITH cards AS (
      INSERT INTO saved_cards(owner_user_id) SELECT unnest(${donors}::uuid[]) RETURNING id,owner_user_id
    )
    INSERT INTO card_pledges(owner_user_id,card_id,petition_id,charity_id,usd_minor_units,pledged_at)
    SELECT c.owner_user_id,c.id,b.petition_id,b.charity_id,CASE WHEN b.charity_id=${charity} THEN 100 ELSE 200 END,now()
    FROM cards c CROSS JOIN petition_charities b WHERE b.petition_id=${petition}
  `)
  expect(cards.rowCount).toBe(99998)
  const card = await attachCard(owner, 'fake-valid-nonce')
  await pledgeCard(owner, card, petition, charity, 100)
  await pledgeCard(owner, card, petition, other, 200)
  const [global, allocation] = await Promise.all([
    ledgerIndex(),
    charityAccounting(charity, undefined, false),
  ])
  expect(global.accounting).toMatchObject({ pledgedCents: '15000000', balanceCents: '0' })
  expect(allocation?.totals).toMatchObject({ pledgedCents: '5000000', balanceCents: '0' })
  await approveCompletion(admin, petition, 'Verified')
  await requestCollection(admin, petition)
  const seeded = await write(sql`/* seedCampaignSettlements */
    WITH charges AS (
      INSERT INTO payment_charges(owner_user_id,petition_id,charity_id,state,provider_reference)
      SELECT owner_user_id,petition_id,charity_id,'settled',owner_user_id::text||'-'||charity_id::text
      FROM card_pledges WHERE petition_id=${petition} AND owner_user_id<>${owner}
      RETURNING id,charity_id,provider_reference
    )
    INSERT INTO payment_entries(charge_id,kind,usd_minor_units,event_reference)
    SELECT id,'settlement',CASE WHEN charity_id=${charity} THEN 100 ELSE 200 END,'settlement:'||provider_reference FROM charges
  `)
  expect(seeded.rowCount).toBe(99998)
  // The fixture grows an empty ledger by five orders of magnitude in one statement.
  // Refresh planner statistics before measuring reads instead of racing autovacuum.
  await write(sql`/* analyzeCampaign */ ANALYZE payment_charges, payment_entries, card_pledges`)
  const { rows } = await write<{ id: string; charity_id: string }>(sql`/* seedCampaignClaims */
    INSERT INTO payment_charges(owner_user_id,petition_id,charity_id)
    SELECT owner_user_id,petition_id,charity_id FROM card_pledges WHERE petition_id=${petition} AND owner_user_id=${owner}
    RETURNING id,charity_id
  `)
  expect(rows).toHaveLength(2)
  await Promise.all(rows.flatMap(({ id }) => [collectPledge(id), collectPledge(id)]))
  return rows
}

async function* externalReport(donors: string[], claims: { id: string; charity_id: string }[]) {
  for (const donor of donors.toSorted()) {
    for (const id of [charity, other]) {
      yield JSON.stringify({
        eventReference: `settlement:${donor}-${id}`,
        kind: 'settlement',
        charityId: id,
        usdCents: id === charity ? 100 : 200,
      })
    }
  }
  for (const { id, charity_id } of claims.toSorted((a, b) => a.id.localeCompare(b.id))) {
    yield JSON.stringify({
      eventReference: `settlement:preview-${id}`,
      kind: 'settlement',
      charityId: charity_id,
      usdCents: charity_id === charity ? 100 : 200,
    })
  }
}

test('100000 pledges reconcile across both charities after concurrent delivery', async () => {
  const donors = await prepareCampaign()
  expect(donors).toHaveLength(49999)
  const months = new Set([currentMonth()])
  const claims = await seedCampaign(donors)
  months.add(currentMonth())
  const reports = await Promise.all(Array.from(months, monthlyAccounting))
  expect(
    reports.reduce((sum, report) => sum + BigInt(report?.totals.newPledgesCents ?? 0), 0n),
  ).toBe(15000000n)
  expect(reports.reduce((sum, report) => sum + BigInt(report?.totals.settledCents ?? 0), 0n)).toBe(
    15000000n,
  )
  const report = await statementFingerprint(externalReport(donors, claims), 100000)
  await attestStatement(admin, petition, new Date(), report)
  expect((await statementChecks(null)).rows).toContainEqual(
    expect.objectContaining({ post_id: petition, mismatch: false }),
  )
  const ledger = await paymentAccounting(petition)
  expect(ledger?.activity).toEqual({
    supporters: 50000,
    pledges: 100000,
    settled: 100000,
    withdrawn: 0,
    withdrawnCents: '0',
  })
  expect(ledger?.charities.map(c => c.balanceCents)).toEqual(['5000000', '10000000'])
  const index = await ledgerIndex()
  expect(index.accounting).toMatchObject({
    pledgedCents: '15000000',
    settledCents: '15000000',
    balanceCents: '15000000',
  })
  expect(index.petitions).toContainEqual(
    expect.objectContaining({ id: petition, pledgedCents: '15000000' }),
  )
  const allocation = await charityAccounting(charity, undefined, false)
  expect(allocation?.totals).toMatchObject({
    pledgedCents: '5000000',
    settledCents: '5000000',
    balanceCents: '5000000',
  })
  expect(allocation?.petitions).toContainEqual(
    expect.objectContaining({ id: petition, ...allocation?.totals }),
  )
  const creator = await creatorResults(owner)
  expect(creator.months.reduce((sum, m) => sum + BigInt(m.settledCents), 0n)).toBe(15000000n)
  expect(creator).toEqual({
    months: creator.months,
    pledges: 100000,
    settledPledges: 100000,
    nextCharityCursor: null,
    charities: [
      {
        id: other,
        name: 'Shelter',
        pledges: 50000,
        settledPledges: 50000,
        pledgedCents: '10000000',
        settledCents: '10000000',
      },
      {
        id: charity,
        name: 'Water',
        pledges: 50000,
        settledPledges: 50000,
        pledgedCents: '5000000',
        settledCents: '5000000',
      },
    ],
    petitions: 1,
    fulfilled: 1,
    supporters: 50000,
    pledgedCents: '15000000',
    settledCents: '15000000',
  })
  expect((await pledgeHistory(owner, undefined, 'receipts')).pledges).toHaveLength(2)
})
