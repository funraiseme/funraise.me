import { expect, test } from 'bun:test'
import { socialFixture } from './social-fixture.mts'

const { call, actors } = socialFixture()
test('deadline consent defaults off and is scoped to the authenticated recipient', async () => {
  const path = '/notifications/preferences'
  await call('/notifications?activity=invalid', 1, undefined, 422)
  const empty = { reminders: false, expirations: false }
  const selected = { reminders: true, expirations: false }
  await call(path, undefined, selected, 401)
  expect((await call('/notifications', 1)).preferences).toEqual(empty)
  await call(path, 1, { ...selected, userId: actors[2].id }, 422)
  await call(path, 1, { ...selected, expirations: 'true' }, 422)
  await call(path, 1, { ...selected, reminders: 1 }, 422)
  expect(await call(path, 1, selected)).toEqual(selected)
  expect((await call('/notifications', 1)).preferences).toEqual(selected)
  expect((await call('/notifications', 2)).preferences).toEqual(empty)
  expect(await call(path, 1, empty)).toEqual(empty)
  expect((await call('/notifications', 1)).preferences).toEqual(empty)
})
