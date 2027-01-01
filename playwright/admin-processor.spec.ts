import { expect } from '@playwright/test'
import { test } from './helpers/test'
import { navigateTo } from './helpers/hydration'
import { seedProcessorIssue } from './helpers/processor-issue'
import { signIn } from './helpers/sign-in'

test('an administrator resolves a processor discrepancy and reads the private note in history', async ({
  page,
}) => {
  await signIn(page, 'reviewer@example.test')
  const reference = await seedProcessorIssue()
  await navigateTo(page, '/admin')
  await page.getByTestId('admin-tab').filter({ hasText: 'Reconciliation' }).click()
  await expect(page.getByRole('heading', { name: 'Processor reconciliation' })).toBeVisible()
  const issue = page.getByTestId('processor-issue').filter({ hasText: reference })
  await expect(issue).toContainText('Settlement · $12.50')
  const note = 'Verified against the settlement statement'
  await issue.getByTestId('resolution-note').fill(note)
  await issue.getByTestId('apply-change').click()
  await expect(issue).toHaveCount(0)
  await page.getByTestId('processor-scope').click()
  await expect(issue).toContainText(note)
  await expect(issue.getByTestId('resolution-note')).toHaveCount(0)
  await navigateTo(page, '/admin?tab=processor&state=resolved&lang=es')
  await expect(page.getByRole('heading', { name: 'Discrepancias resueltas' })).toBeVisible()
  await expect(issue).toContainText(note)
  await page.getByTestId('processor-scope').click()
  await expect(page.getByRole('heading', { name: 'Discrepancias pendientes' })).toBeVisible()
})
