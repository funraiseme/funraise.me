import { expect } from '@playwright/test'
import { test } from './helpers/test'
import { signIn } from './helpers/sign-in'
import { navigateTo } from './helpers/hydration'

test('a creator can correct a missing charity and recover from an expired session without losing the draft', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 750 })
  await signIn(page)
  await navigateTo(page, '/create?lang=es')
  const title = `Abre la plaza ${crypto.randomUUID()}`
  const proof = 'Publica las fechas de apertura.'
  const charity = page.getByRole('checkbox', { name: 'Repair Together' })
  const submit = page.getByTestId('submit')
  const alert = page.getByRole('main').getByRole('alert')
  await page.getByTestId('post-target').selectOption({ label: 'Evergreen Trails' })
  await page.getByTestId('post-name').fill(title)
  await page.getByTestId('post-body').fill(proof)
  await submit.click()
  await expect(alert).toContainText('Elige entre 1 y 25 organizaciones')
  await charity.check()
  await expect(alert).toHaveCount(0)

  await page.context().clearCookies()
  await submit.click()
  const recovery = page.getByTestId('publish-sign-in')
  await expect(recovery).toHaveAttribute('href', '/account?lang=es')
  await expect(recovery).toHaveAttribute('target', '_blank')
  await expect(page.getByTestId('post-name')).toHaveValue(title)
  await expect(page.getByTestId('post-body')).toHaveValue(proof)
  await expect(charity).toBeChecked()
})
