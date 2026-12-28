import { afterEach, beforeEach, expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { beginTransaction, write } from '../../data-stores/psql/index.mts'
import {
  ledgerIndex,
  petitionAccounting,
  previewAccounting,
  publicAccounting,
} from './accounting.mts'
import { approveCompletion, requestCollection, setCompletionPermission } from './completion.mts'
import { createPetition } from './create.mts'
import { pledgeConfirmation } from './confirmation.mts'
import { pledgeHistory } from '../accounts/pledges.mts'
import { memberFulfillment, resolveFulfillment, submitFulfillment } from './fulfillment.mts'
import { lockPetition } from './lock.mts'
import { pledgeCard, PledgeUnavailableError, revokePledge } from './pledge.mts'

const admin = '019d0000-0000-7000-8000-000000000001'
const staff = '019d0000-0000-7000-8000-000000000002'
const member = '019d0000-0000-7000-8000-000000000003'
const moderator = '019d0000-0000-7000-8000-000000000004'
const card = '019d0000-0000-7000-8000-000000000005'
const parks = '019d0000-0000-7000-8000-000000000006'
const forests = '019d0000-0000-7000-8000-000000000007'
const extra = '019d0000-0000-7000-8000-000000000008'
const petition = '019d0000-0000-7000-8000-000000000009'
const discussion = '019d0000-0000-7000-8000-000000000010'
const brand = '019d0000-0000-7000-8000-000000000011'

if (!new URL(process.env.DATABASE_URL ?? '').pathname.startsWith('/voucha-tmp-')) {
  throw new Error('Petition tests require a temporary database')
}

beforeEach(async () => {
  await using tx = await beginTransaction()
  await tx(sql`/* seedUsers */ INSERT INTO users (id, role)
    VALUES (${admin}, 'admin'), (${member}, 'member'), (${staff}, 'staff'), (${moderator}, 'moderator')`)
  await tx(
    sql`/* seedCard */ INSERT INTO saved_cards (owner_user_id, id) VALUES (${member}, ${card})`,
  )
  await tx(sql`/* seedTopics */ INSERT INTO topics (id, type, name) VALUES
    (${parks}, 'charity', 'Parks'), (${forests}, 'charity', 'Forests'),
    (${extra}, 'charity', 'Other'), (${brand}, 'brand', 'Company')`)
  await tx(sql`/* seedVerifiedCharities */ INSERT INTO verified_charities (charity_id, verified_by_id)
    VALUES (${parks}, ${admin}), (${forests}, ${admin})`)
  await createPetition(tx, {
    id: petition,
    authorId: member,
    title: 'Plant trees',
    charityIds: [parks, forests],
  })
  await tx(sql`/* seedDiscussion */ INSERT INTO posts (id, type, author_user_id, title)
    VALUES (${discussion}, 'discussion', ${member}, 'A question')`)
  await tx.commit()
})

afterEach(async () => {
  await using tx = await beginTransaction()
  await tx(
    sql`/* cleanTestReviews */ DELETE FROM fulfillment_submissions WHERE petition_id = ${petition}`,
  )
  await tx(
    sql`/* cleanTestRevocations */ DELETE FROM revoked_pledges WHERE petition_id = ${petition}`,
  )
  await tx(sql`/* cleanOutbox */ DELETE FROM collection_requests WHERE petition_id = ${petition}`)
  await tx(
    sql`/* cleanApprovals */ DELETE FROM petition_completions WHERE petition_id = ${petition}`,
  )
  await tx(sql`/* cleanPledges */ DELETE FROM card_pledges WHERE petition_id = ${petition}`)
  await tx(sql`/* cleanPosts */ DELETE FROM posts WHERE id IN (${petition}, ${discussion})`)
  await tx(
    sql`/* cleanVerifiedCharities */ DELETE FROM verified_charities WHERE verified_by_id = ${admin}`,
  )
  await tx(
    sql`/* cleanTopics */ DELETE FROM topics WHERE id IN (${parks}, ${forests}, ${extra}, ${brand})`,
  )
  await tx(sql`/* cleanCards */ DELETE FROM saved_cards WHERE owner_user_id = ${member}`)
  await tx(sql`/* cleanPermissions */ UPDATE completion_permissions
    SET is_enabled = FALSE, updated_by_id = NULL WHERE updated_by_id = ${admin}`)
  await tx(
    sql`/* cleanUsers */ DELETE FROM users WHERE id IN (${admin}, ${member}, ${staff}, ${moderator})`,
  )
  await tx.commit()
})

test('beneficiaries are required, must be charity topics and only belong to petitions', async () => {
  await expect(
    write(sql`/* orphanPetition */
    INSERT INTO posts (type, author_user_id, title, first_charity_id)
    VALUES ('petition', ${member}, 'Missing beneficiaries', ${parks})`),
  ).rejects.toMatchObject({ code: '23503' })
  await expect(
    write(sql`/* brandBeneficiary */ INSERT INTO petition_charities (petition_id, charity_id)
    VALUES (${petition}, ${brand})`),
  ).rejects.toMatchObject({ code: '23503' })
  await expect(
    write(sql`/* discussionBeneficiary */ INSERT INTO petition_charities (petition_id, charity_id)
    VALUES (${discussion}, ${parks})`),
  ).rejects.toMatchObject({ code: '23503' })
})

test('pledges bind to one eligible beneficiary and public totals do not reveal owner amounts', async () => {
  const initial = await publicAccounting()
  const index = await ledgerIndex(discussion)
  expect(index.petitions[0].id).toBe(petition)
  await pledgeCard(member, card, petition, parks, 1200)
  expect(await petitionAccounting(petition)).toEqual({
    currency: 'USD',
    pledgedCents: '1200',
    charities: [
      { charityId: parks, charityName: 'Parks', pledgedCents: '1200' },
      { charityId: forests, charityName: 'Forests', pledgedCents: '0' },
    ],
  })
  await pledgeCard(member, card, petition, forests, 1775)
  await expect(pledgeCard(member, card, petition, parks, 500)).rejects.toBeInstanceOf(
    PledgeUnavailableError,
  )
  expect((await petitionAccounting(petition))?.pledgedCents).toBe('2975')
  expect(BigInt((await publicAccounting()).pledgedCents)).toBe(BigInt(initial.pledgedCents) + 2975n)
  expect((await previewAccounting(petition, member))?.charities.map(row => row.ownCents)).toEqual([
    '1200',
    '1775',
  ])
  expect((await previewAccounting(petition, staff))?.charities.map(row => row.ownCents)).toEqual([
    null,
    null,
  ])
  expect(await petitionAccounting(discussion)).toBeNull()
  expect(await previewAccounting(discussion, null)).toBeNull()
})

test('the server rejects wrong cards, invalid amounts and charities outside the petition', async () => {
  await Promise.all(
    [0, -1, 0.25, Number.MAX_SAFE_INTEGER + 1].map(cents =>
      expect(pledgeCard(member, card, petition, parks, cents)).rejects.toThrow(),
    ),
  )
  await expect(pledgeCard(staff, card, petition, parks, 500)).rejects.toBeInstanceOf(
    PledgeUnavailableError,
  )
  await expect(pledgeCard(member, card, petition, extra, 500)).rejects.toBeInstanceOf(
    PledgeUnavailableError,
  )
  await expect(pledgeCard(member, card, discussion, parks, 500)).rejects.toThrow()
  expect((await petitionAccounting(petition))?.pledgedCents).toBe('0')
})

test('localized confirmations name only the chosen beneficiary and amount', async () => {
  await pledgeCard(member, card, petition, parks, 500)
  await pledgeCard(member, card, petition, forests, 1775)
  await expect(pledgeConfirmation(staff, petition, parks, 'en')).rejects.toThrow()
  const english = await pledgeConfirmation(member, petition, parks, 'en')
  expect(english.text).toContain('5.00')
  expect(english.text).toContain('to Funraise for a grant to Parks')
  expect(english.text).toContain('have not charged')
  expect(english.text).toContain('Plant trees')
  expect(english.text).not.toContain(card)
  const spanish = await pledgeConfirmation(member, petition, forests, 'es')
  expect(spanish.text).toContain('17,75')
  expect(spanish.text).toContain('a Funraise para una subvención a Forests')
  expect(spanish.text).toContain('No hemos cobrado')
})

test('completion applies to all charities and only an admin may request collection once', async () => {
  await expect(requestCollection(admin, petition)).rejects.toThrow()
  await expect(setCompletionPermission(staff, 'staff', true)).rejects.toThrow()
  await expect(approveCompletion(member, petition, 'proof')).rejects.toThrow()
  await expect(approveCompletion(admin, petition, ' ')).rejects.toThrow()
  await setCompletionPermission(admin, 'staff', true)
  await setCompletionPermission(admin, 'staff', false)
  await expect(approveCompletion(staff, petition, 'proof')).rejects.toThrow()
  await setCompletionPermission(admin, 'moderator', true)
  await approveCompletion(moderator, petition, 'proof')
  await expect(approveCompletion(admin, petition, 'proof')).rejects.toThrow()
  await expect(pledgeCard(member, card, petition, parks, 500)).rejects.toBeInstanceOf(
    PledgeUnavailableError,
  )
  await expect(pledgeCard(member, card, petition, forests, 500)).rejects.toBeInstanceOf(
    PledgeUnavailableError,
  )
  await expect(requestCollection(moderator, petition)).rejects.toThrow()
  await requestCollection(admin, petition)
  await expect(requestCollection(admin, petition)).rejects.toThrow()
})

// Pause each writer before commit so the other connection still sees the previous state.
test('approval in flight freezes both new pledges and existing commitments', async () => {
  await pledgeCard(member, card, petition, forests, 750)
  await using tx = await beginTransaction()
  await lockPetition(tx, petition)
  await tx(sql`/* pendingCompletion */ INSERT INTO petition_completions (petition_id, approved_by_id, evidence)
    VALUES (${petition}, ${admin}, 'proof')`)
  await expect(pledgeCard(member, card, petition, parks, 500)).rejects.toMatchObject({
    code: '55P03',
  })
  await expect(revokePledge(member, petition, forests)).rejects.toThrow()
  await tx.commit()
  expect((await petitionAccounting(petition))?.pledgedCents).toBe('750')
  expect((await pledgeHistory(member)).pledges).toMatchObject([
    { charityId: forests, status: 'approved', pledgedCents: '750' },
  ])
})

test('a challenge in flight prevents collection from bypassing review', async () => {
  await approveCompletion(admin, petition, 'Done')
  await using tx = await beginTransaction()
  await lockPetition(tx, petition)
  await tx(sql`/* pendingChallenge */
    INSERT INTO fulfillment_submissions
      (petition_id, submitted_by_id, kind, body, approved_at, approved_by_id, approval_evidence)
    SELECT petition_id, ${member}, 'challenge', 'Incomplete', approved_at, approved_by_id, evidence
    FROM petition_completions WHERE petition_id = ${petition}`)
  await expect(requestCollection(admin, petition)).rejects.toThrow()
  await tx.commit()
  expect(await memberFulfillment(member, petition)).toMatchObject({
    queued: false,
    items: [{ kind: 'challenge', resolution: null }],
  })
})

test('a collection in flight cannot leave a pending challenge on a queued petition', async () => {
  await approveCompletion(admin, petition, 'Done')
  await using tx = await beginTransaction()
  await lockPetition(tx, petition)
  await tx(sql`/* pendingCollection */ INSERT INTO collection_requests (petition_id, requested_by_id)
    VALUES (${petition}, ${admin})`)
  await expect(submitFulfillment(member, petition, 'challenge', 'Incomplete')).rejects.toThrow()
  await tx.commit()
  expect(await memberFulfillment(member, petition)).toMatchObject({ queued: true, items: [] })
})

test('create rejects empty and repeated beneficiary lists before inserting the post', async () => {
  await using tx = await beginTransaction()
  const post = {
    id: '019d0000-0000-7000-8000-000000000012',
    authorId: member,
    title: 'Plant trees',
  }
  await expect(createPetition(tx, { ...post, charityIds: [] })).rejects.toThrow()
  await expect(createPetition(tx, { ...post, charityIds: [parks, parks] })).rejects.toThrow()
  await createPetition(tx, { ...post, charityIds: [parks, forests, extra] })
  const result = await tx(sql`/* threeBeneficiaries */
    SELECT charity_id FROM petition_charities WHERE petition_id = ${post.id} ORDER BY charity_id
  `)
  expect(result.rows.map(row => row.charity_id)).toEqual([parks, forests, extra])
})

test('expired petitions reject new pledges, evidence and approval while retaining cancellation rights', async () => {
  await pledgeCard(member, card, petition, parks, 500)
  await write(sql`/* expirePetition */ INSERT INTO petition_deadlines (petition_id, expires_at)
    VALUES (${petition}, statement_timestamp())`)
  await expect(pledgeCard(member, card, petition, forests, 500)).rejects.toBeInstanceOf(
    PledgeUnavailableError,
  )
  await expect(approveCompletion(admin, petition, 'Too late')).rejects.toThrow()
  await expect(requestCollection(admin, petition)).rejects.toThrow()
  expect(await submitFulfillment(member, petition, 'evidence', 'Too late')).toBeNull()
  const { pledges } = await pledgeHistory(member)
  expect(pledges[0]).toMatchObject({
    expired: true,
    status: 'pledged',
    receiptReference: null,
    settledAt: null,
  })
  expect(pledges[0].expiresAt).toBeInstanceOf(Date)
  await revokePledge(member, petition, parks)
  expect((await pledgeHistory(member)).pledges).toEqual([])
})

test('an approval made before the deadline remains collectible after it passes', async () => {
  await write(sql`/* setFutureDeadline */ INSERT INTO petition_deadlines (petition_id, expires_at)
    VALUES (${petition}, statement_timestamp() + INTERVAL '1 day')`)
  await pledgeCard(member, card, petition, parks, 500)
  await approveCompletion(admin, petition, 'Done')
  await write(sql`/* simulateEarlierApproval */ UPDATE petition_completions
    SET approved_at = statement_timestamp() - INTERVAL '2 days' WHERE petition_id = ${petition}`)
  await write(sql`/* passDeadline */ UPDATE petition_deadlines
    SET expires_at = statement_timestamp() - INTERVAL '1 day' WHERE petition_id = ${petition}`)
  expect((await pledgeHistory(member)).pledges[0]).toMatchObject({
    expired: false,
    status: 'approved',
  })
  await expect(revokePledge(member, petition, parks)).rejects.toBeInstanceOf(PledgeUnavailableError)
  const dispute = await submitFulfillment(member, petition, 'challenge', 'Please verify the date')
  if (!dispute)
    throw new Error('Approved petitions must remain open to challenges until collection')
  await expect(requestCollection(admin, petition)).rejects.toThrow()
  expect(await resolveFulfillment(admin, petition, dispute.id, 'dismiss', 'Checked date')).toBe(
    true,
  )
  await requestCollection(admin, petition)
  expect((await pledgeHistory(member)).pledges[0]).toMatchObject({
    expired: false,
    status: 'ready',
  })
})
