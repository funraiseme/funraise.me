import { expect } from '@playwright/test'
import { test } from './helpers/test'
import { navigateTo } from './helpers/hydration'
import { seedStatementHistory } from './helpers/statement-history'

test('signed-out visitors can trace a match back to a discrepancy in Spanish', async ({ page }) => {
  const id = await seedStatementHistory()
  await navigateTo(page, `/accounting?id=${id}`)
  await page.getByTestId('statement-history').click()
  await expect(page.getByRole('heading', { name: 'Reconciliation history' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Matched' })).toBeVisible()
  await page.getByTestId('language').click()
  await expect(page.getByRole('heading', { name: 'Historial de conciliación' })).toBeVisible()
  await page.getByTestId('next-page').click()
  await expect(page.getByRole('heading', { name: 'Discrepancia' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Extracto registrado' })).toBeVisible()
  await expect(page.getByTestId('next-page')).toHaveCount(0)
  await page.getByRole('link', { name: /Cuentas de la petición/ }).click()
  await expect(page.getByTestId('statement-history')).toContainText('Ver historial de conciliación')
})
