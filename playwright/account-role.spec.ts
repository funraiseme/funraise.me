import { signIn } from './helpers/sign-in'
import { navigateTo, reloadPage } from './helpers/hydration'
import { test } from './helpers/test'
import { expect } from '@playwright/test'

test('a promotion shows staff navigation only after another sign-in', async ({
  page,
  staffPage,
}) => {
  const email = `${crypto.randomUUID()}@example.test`
  await signIn(page, email)
  await signIn(staffPage, 'admin@example.test')
  const profile = await page.request.get('/api/v1/me')
  const { user }: { user: { id: string } } = await profile.json()
  await navigateTo(page, '/account')
  await expect(page.getByTestId('sign-out')).toBeVisible()
  const account = `/api/v1/admin/accounts/${user.id}`
  expect((await staffPage.request.post(account, { data: { role: 'staff' } })).ok()).toBe(true)
  await reloadPage(page)
  await expect(page.getByTestId('login-name')).toBeVisible()
  await expect(page.getByTestId('staff')).toHaveCount(0)
  await signIn(page, email)
  await reloadPage(page)
  await expect(page.getByTestId('staff')).toBeVisible()
  expect((await staffPage.request.post(account, { data: { role: 'member' } })).ok()).toBe(true)
  await reloadPage(page)
  await expect(page.getByTestId('login-name')).toBeVisible()
  await expect(page.getByTestId('staff')).toHaveCount(0)
})
