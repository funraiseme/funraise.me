import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../../../data-stores/psql/index.mts'
import { adminFixture } from './admin-fixture.mts'

const { request, actors } = adminFixture()

test('only administrators can read processor reports and resolve a discrepancy with a note', async () => {
  const { admin, member, reviewer, limitedAdmin, base } = actors()
  const path = '/processor'
  await request(path, null, 401)
  await request(path, reviewer, 403)
  await request(path, member, 403)
  await request(`${path}?cursor=bad`, admin, 422)
  await request(`${path}?state=all`, admin, 422)
  const reference = `settlement:synthetic-${Bun.randomUUIDv7()}`
  const { rows } = await write<{ id: string }>(sql`/* seedProcessorReview */
    INSERT INTO processor_discrepancies(event_reference,kind,expected_minor_units)
    VALUES (${reference}, 'settlement', 1250) RETURNING id
  `)
  const id = rows[0].id
  try {
    const response = await fetch(base + path, {
      headers: { cookie: `funraise-session=${admin.session}` },
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const page = await response.json()
    expect(page.items).toContainEqual({
      id,
      reference,
      kind: 'settlement',
      expectedCents: '1250',
      firstSeenAt: expect.any(String),
      lastSeenAt: expect.any(String),
      resolvedAt: null,
      note: null,
    })
    const resolution = `${path}/${id}/resolutions`
    const note = 'Confirmed in the settlement report'
    await request(resolution, null, 401, { note })
    await request(resolution, member, 403, { note })
    await request(resolution, reviewer, 403, { note })
    await request('/processor/bad/resolutions', admin, 422, { note })
    await request(resolution, admin, 422, { note, operator: member.id })
    await request(resolution, admin, 422, { note: ' ' })
    await request(resolution, admin, 422, { note: 'x'.repeat(501) })
    await request(resolution, admin, 200, { note: `  ${note}  ` })
    await request(resolution, limitedAdmin, 409, { note: 'Overwrite' })
    const open = await request(path, admin, 200)
    expect(open.items).not.toContainEqual(expect.objectContaining({ id }))
    const resolved = await request(`${path}?state=resolved`, limitedAdmin, 200)
    expect(resolved.items).toContainEqual(
      expect.objectContaining({ id, note, resolvedAt: expect.any(String) }),
    )
    const log = await request('/audit', admin, 200)
    expect(log.items).toContainEqual(
      expect.objectContaining({
        decision: 'resolve_processor_issue',
        subject: id,
        actor: admin.id,
      }),
    )
    expect(JSON.stringify(log)).not.toContain(note)
  } finally {
    await write(sql`/* cleanProcessorReview */ DELETE FROM processor_discrepancies WHERE id=${id}`)
  }
})
