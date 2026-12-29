import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../../../data-stores/psql/index.mts'
import { checkCharityRegistry } from '../../../services/admin/registry.mts'
import {
  pendingApplications,
  reviewApplication,
  submitApplication,
  applicationStatus,
} from '../../../services/social/charities.mts'
import { adminFixture } from './admin-fixture.mts'

const { request, actors, charityId } = adminFixture()
const ein = '723456789'
const modified = new Date(Date.now() - 86400_000)
const digest = 'd'.repeat(64)

async function due() {
  const result = await write(sql`/* ageRegistryCheck */
    UPDATE charity_registry_checks r SET checked_at = now() - interval '9 days'
    FROM charity_applications a WHERE r.charity_application_id = a.id AND a.charity_id = ${charityId}
  `)
  expect(result.rowCount).toBe(1)
}

async function approved() {
  const { items } = await request('/eligibility', actors().admin, 200)
  const result = items.find((item: { id: string }) => item.id === charityId)
  expect(result.due).toBe(false)
  return result.registry
}

async function inspectPending(id: string) {
  const { admin } = actors()
  let calls = 0
  const compare = async (ids: Set<string>) => {
    calls++
    expect(ids.has(ein)).toBe(true)
    return { modified, digest, matches: new Map([[ein, { name: 'Listed name', codes: 'PC' }]]) }
  }
  process.env.FUNRAISE_PREVIEW = '1'
  await checkCharityRegistry(null, compare)
  expect(calls).toBe(0)
  process.env.FUNRAISE_PREVIEW = '0'
  await checkCharityRegistry(null, compare)
  expect(calls).toBe(1)
  await checkCharityRegistry(null, compare)
  expect(calls).toBe(1)
  const queue = await pendingApplications(admin.id)
  expect(queue.applications.find(entry => entry.id === id)?.registry).toMatchObject({
    name: 'Listed name',
    codes: 'PC',
    digest,
    stale: false,
  })
  expect(await reviewApplication(admin.id, id, null)).toBe(true)
}

test('IRS evidence stays private, expires and never changes a verification decision', async () => {
  const previous = process.env.FUNRAISE_PREVIEW
  const { member } = actors()
  const row = await submitApplication(member.id, charityId, {
    legalName: 'Applicant',
    ein,
    website: 'https://school.example.test',
    evidence: 'Test',
  })
  try {
    await inspectPending(row.id)
    expect(await approved()).toMatchObject({ stale: false, name: 'Listed name' })
    expect(JSON.stringify(await applicationStatus(charityId, null))).not.toContain('Listed name')
    await due()
    expect(await approved()).toMatchObject({ stale: true })
    const older = new Date(modified.getTime() - 1000)
    await checkCharityRegistry(null, async () => ({ modified: older, digest, matches: new Map() }))
    expect(await approved()).toMatchObject({ stale: true, name: 'Listed name' })
    await checkCharityRegistry(null, async () => ({
      modified,
      digest: 'c'.repeat(64),
      matches: new Map(),
    }))
    expect(await approved()).toMatchObject({ stale: true, digest })
    await checkCharityRegistry(null, async () => ({
      modified: new Date(),
      digest: 'a'.repeat(64),
      matches: new Map(),
    }))
    expect(await approved()).toMatchObject({ stale: false, name: null, codes: null })
  } finally {
    if (previous === undefined) Reflect.deleteProperty(process.env, 'FUNRAISE_PREVIEW')
    else process.env.FUNRAISE_PREVIEW = previous
    await write(sql`/* cleanRegistryCheck */ DELETE FROM charity_applications WHERE id=${row.id}`)
  }
})
