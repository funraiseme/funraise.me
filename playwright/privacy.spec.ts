import { signIn } from './helpers/sign-in'
import { navigateTo, reloadPage } from './helpers/hydration'
import { test } from './helpers/test'
import { expect } from '@playwright/test'
import { scanCurrentPage } from './helpers/accessibility'

test('a keyboard user can abandon a code and restart sign-in', async ({ page }) => {
  await navigateTo(page, '/account')
  const name = page.getByTestId('login-name')
  await name.fill('Mar')
  await page.keyboard.press('Tab')
  const email = page.getByTestId('login-email')
  await expect(email).toBeFocused()
  await email.fill(`${crypto.randomUUID()}@example.test`)
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('login-code')).toBeFocused()
  await page.getByTestId('start-over').press('Space')
  await expect(name).toBeFocused()
  await expect(page.getByTestId('login-code')).toHaveCount(0)
})

test('a member downloads private records, clears notifications and confirms deletion in Spanish', async ({
  page,
}) => {
  await navigateTo(page, '/account?lang=es')
  await page.getByTestId('login-name').fill('Marta')
  await page.getByTestId('login-email').fill(`${crypto.randomUUID()}@example.test`)
  await page.getByTestId('login-submit').click()
  await page.getByTestId('login-code').fill(await page.getByTestId('test-code').innerText())
  await page.getByTestId('login-submit').click()
  const profile = page.getByTestId('my-public-profile')
  await expect(profile).toHaveAccessibleName(/Mi perfil público/)
  const title = `Amplía el sendero ${crypto.randomUUID()}`
  const petition = await page.request.post('/api/v1/posts', {
    data: {
      type: 'petition',
      title,
      body: 'Publica las fechas del proyecto.',
      topicId: '019d1100-0000-7000-8000-000000000008',
      charityIds: ['019d1100-0000-7000-8000-000000000002'],
    },
  })
  expect(petition.status()).toBe(201)
  const { id } = await petition.json()
  await profile.click()
  await expect(page).toHaveURL(/\/people\/[a-f0-9-]+\?lang=es$/u)
  await expect(page.getByRole('heading', { name: 'Marta' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Peticiones públicas' })).toContainText('0 / 1')
  await expect(page.getByTestId('member-contribution')).toContainText(title)
  await page.getByTestId('account').click()
  await page.getByTestId('account-privacy').click()
  await page.getByTestId('personal-export').press('Enter')
  await expect(page.getByTestId('personal-download')).toBeFocused()
  const ready = page.waitForEvent('download')
  await page.keyboard.press('Enter')
  expect((await ready).suggestedFilename()).toBe('funraise-me-1.json')
  await page.getByTestId('inbox-retention').click()
  await page.getByTestId('clear-inbox').click()
  await expect(page.getByText('Bandeja vacía.')).toBeVisible()
  await page.getByTestId('delete-account').press('Enter')
  await page.getByTestId('request-deletion').press('Space')
  await expect(page.getByTestId('deletion-code')).toBeFocused()
  expect(await scanCurrentPage(page)).toStrictEqual([])
  await page
    .getByTestId('deletion-code')
    .fill(await page.getByTestId('preview-deletion-code').innerText())
  await page.getByTestId('confirm-deletion').click()
  await expect(page.getByTestId('login-name')).toBeVisible()
  await expect(page.getByTestId('account-privacy')).toHaveCount(0)
  await expect(profile).toHaveCount(0)
  // A previously shared petition stays readable after its creator closes the account.
  await navigateTo(page, `/posts/${id}`)
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
  await expect(page.getByText('Deleted member')).toBeVisible()
  await expect(page.getByTestId('post-author')).toHaveCount(0)
})

test('a member signs out a second browser then ends all sessions', async ({ page, staffPage }) => {
  const email = `${crypto.randomUUID()}@example.test`
  await signIn(page, email)
  await signIn(staffPage, email)
  await navigateTo(page, '/account')
  await page.getByTestId('list-sessions').click()
  await page.getByTestId('end-session').click()
  await expect(page.getByTestId('end-session')).toHaveCount(0)
  await navigateTo(staffPage, '/account')
  await expect(staffPage.getByTestId('login-name')).toBeVisible()
  await page.getByTestId('end-all').click()
  await expect(page.getByTestId('login-name')).toBeVisible()
})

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
