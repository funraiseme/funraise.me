import { test } from 'bun:test'
import { PDFDocument } from 'pdf-lib'
import { adminFixture } from './admin-fixture.mts'

const { request, actors, petitionId, charityId } = adminFixture()

test('only administrators may submit or retrieve private bank evidence', async () => {
  const { admin, reviewer, member } = actors()
  const path = `/payments/${petitionId}/grants/${charityId}`
  const read = `/grants/${charityId}/release`
  const action = {
    action: 'release',
    reference: 'return-1',
    reason: 'Rejected before processing',
    outcome: 'confirmed_unpaid',
  }
  await request(read, null, 401)
  await request(read, member, 403)
  await request(read, reviewer, 403)
  await request(read, admin, 404)
  await request(path, null, 401, action)
  await request(path, member, 403, action)
  await request(path, reviewer, 403, action)
  await request(path, admin, 422, action)
  const pdf = await PDFDocument.create()
  pdf.addPage().drawText('Not processed')
  const evidence = await pdf.saveAsBase64()
  await request(path, admin, 422, { ...action, evidence, outcome: 'unknown' })
  await request(path, admin, 409, { ...action, evidence })
})
