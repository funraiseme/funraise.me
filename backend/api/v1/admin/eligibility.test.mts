import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../../../data-stores/psql/index.mts'
import { adminFixture } from './admin-fixture.mts'

const { request, actors, charityId } = adminFixture()

test('eligibility reviews are private, versioned and restricted to independent administrators', async () => {
  const { member, admin, limitedAdmin, reviewer } = actors()
  const path = '/eligibility'
  const renew = `${path}/${charityId}`
  await request(path, member, 403)
  await request(path, reviewer, 403)
  await request(renew, admin, 422, { confirmed: 'yes' })
  const approved = await write(sql`/* seedRenewal */
   WITH eligible AS (
     INSERT INTO verified_charities(charity_id,verified_by_id,verified_at)
     VALUES(${charityId},${admin.id},now()-interval '91 days')
   )
   INSERT INTO charity_applications(charity_id,submitted_by_id,legal_name,ein,website,evidence,reviewed_by_id,approved_at)
   VALUES(${charityId},${limitedAdmin.id},'Education','123456789','https://school.example.test','checked',${admin.id},now()-interval '91 days')
 `)
  expect(approved.rowCount).toBe(1)
  try {
    const { items } = await request('/eligibility?due=true', admin, 200)
    const row = items.find((item: { id: string }) => item.id === charityId)
    expect(row.due).toBe(true)
    const data = { revision: row.revision, confirmed: 'yes' }
    await request(renew, limitedAdmin, 409, data)
    await request(renew, admin, 200, data)
    await request(renew, admin, 409, data)
    const current = await request(path, admin, 200)
    expect(current.items).toContainEqual(expect.objectContaining({ id: charityId, due: false }))
  } finally {
    await write(
      sql`/* cleanRenewal */ DELETE FROM charity_applications WHERE charity_id=${charityId}`,
    )
  }
})
