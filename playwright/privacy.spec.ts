import { navigateTo } from './helpers/hydration'
import { test } from './helpers/test'
import { expect } from '@playwright/test'

test('a member downloads private records, clears notifications and confirms deletion in Spanish', async ({
  page,
}) => {
  await navigateTo(page, '/account?lang=es')
  await page.getByTestId('login-name').fill('Marta')
  await page.getByTestId('login-email').fill(`${crypto.randomUUID()}@example.test`)
  await page.getByTestId('login-submit').click()
  await page.getByTestId('login-code').fill(await page.getByTestId('test-code').innerText())
  await page.getByTestId('login-submit').click()
  await page.getByTestId('account-privacy').click()
  await page.getByTestId('personal-export').click()
  const ready = page.waitForEvent('download')
  await page.getByTestId('personal-download').click()
  expect((await ready).suggestedFilename()).toBe('funraise-me-1.json')
  await page.getByTestId('inbox-retention').click()
  await page.getByTestId('clear-inbox').click()
  await expect(page.getByText('Bandeja vacía.')).toBeVisible()
  await page.getByTestId('delete-account').click()
  await page.getByTestId('request-deletion').click()
  await page
    .getByTestId('deletion-code')
    .fill(await page.getByTestId('preview-deletion-code').innerText())
  await page.getByTestId('confirm-deletion').click()
  await expect(page.getByTestId('login-name')).toBeVisible()
  await expect(page.getByTestId('account-privacy')).toHaveCount(0)
})
