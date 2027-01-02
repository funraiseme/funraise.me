import { expect, type Locator, type Page } from '@playwright/test'
import { navigateTo } from './helpers/hydration'
import { publishPledges } from './helpers/publish-pledges'
import { signIn } from './helpers/sign-in'
import { test } from './helpers/test'

function pledge(page: Page) {
  return page.getByRole('article').filter({ hasText: 'Evergreen Trails' })
}

async function review(row: Locator, amount: string) {
  await row.getByTestId('edit-pledge').press('Enter')
  await row.getByTestId('edit-pledge-amount').fill(amount)
  await row.getByTestId('review-pledge-edit').press('Enter')
  await expect(row.getByTestId('confirm-pledge-edit')).toBeVisible()
}

async function change(row: Locator, amount: string) {
  await review(row, amount)
  await row.getByTestId('confirm-pledge-edit').press('Enter')
  await expect(row.getByTestId('confirm-pledge-edit')).toHaveCount(0)
  await expect(row).toContainText(amount)
}

test('a donor sees conflicts after refreshing a stale pledge and can cancel the latest revision', async ({
  page,
  staffPage,
}) => {
  const email = `${crypto.randomUUID()}@example.test`
  await signIn(page, email)
  await signIn(staffPage, email)
  const card = await page.request.post('/api/v1/payments/cards', {
    data: { nonce: 'fake-valid-nonce' },
  })
  expect(card.ok()).toBe(true)
  const { id } = await publishPledges(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await navigateTo(page, '/account?lang=es')
  await navigateTo(staffPage, '/account?lang=es')
  const row = pledge(page)
  const other = pledge(staffPage)
  const alert = page.getByRole('main').getByRole('alert')
  await row.getByTestId('cancel-pledge').press('Enter')
  await change(other, '11,00')
  await row.getByTestId('confirm-cancel').press('Enter')
  await expect(row).toContainText('11,00')
  await expect(alert).toContainText('No se pudo cancelar el compromiso para Evergreen Trails')

  await review(row, '12,00')
  await change(other, '13,00')
  await row.getByTestId('confirm-pledge-edit').press('Enter')
  await expect(row).toContainText('13,00')
  await expect(alert).toContainText('No se aplicaron los cambios para Evergreen Trails')

  await change(row, '13,25')
  await expect(alert).toHaveCount(0)
  await expect(
    page.getByText(/Actualizaste tu compromiso a 13,25.*para Evergreen Trails/),
  ).toBeVisible()
  await row.getByTestId('cancel-pledge').press('Enter')
  await row.getByTestId('confirm-cancel').press('Enter')
  await expect(row).toHaveCount(0)
  await expect(alert).toHaveCount(0)
  await expect(
    page.getByText(/Cancelaste el compromiso de 13,25.*para Evergreen Trails/),
  ).toBeVisible()

  await test.step('Keep the edited amount if sign-in expires before confirmation', async () => {
    await review(other, '15,01')
    await staffPage.context().clearCookies()
    await other.getByTestId('confirm-pledge-edit').press('Enter')
    await expect(other.getByTestId('pledge-sign-in')).toHaveAttribute('href', '/account?lang=es')
    await expect(other.getByTestId('edit-pledge-amount')).toHaveValue('15,01')
  })

  await test.step('Keep the amount and charity when the session expires', async () => {
    await navigateTo(page, `/posts/${id}?lang=es`)
    const choice = page.getByRole('radio', { name: /Evergreen Trails/ })
    await choice.check()
    await page.getByTestId('pledge-amount').fill('14,01')
    await page.context().clearCookies()
    await page.getByTestId('pledge-confirm').press('Enter')
    const recovery = page.getByTestId('pledge-sign-in')
    await expect(recovery).toHaveAttribute('href', '/account?lang=es')
    await expect(recovery).toHaveAttribute('target', '_blank')
    await expect(page.getByTestId('pledge-amount')).toHaveValue('14,01')
    await expect(choice).toBeChecked()
  })
})
