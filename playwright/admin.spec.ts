import { waitForSettlement } from './helpers/admin-grants'
import { publishPledges } from './helpers/publish-pledges'
import { PDFDocument } from 'pdf-lib'
import { readFile } from 'node:fs/promises'
import { signIn } from './helpers/sign-in'
import { navigateTo } from './helpers/hydration'
import { test } from './helpers/test'
import { expect, type Page } from '@playwright/test'

async function login(page: Page, email: string) {
  await navigateTo(page, '/account')
  await page.getByTestId('login-name').fill('Sam')
  await page.getByTestId('login-email').fill(email)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('start-over')).toBeVisible()
  await page.getByTestId('login-code').fill(await page.getByTestId('test-code').innerText())
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('sign-out')).toBeVisible()
}

test('only authorized staff approve evidence and an admin collects each beneficiary separately', async ({
  page: donor,
  staffPage: page,
}) => {
  const supporter = `${crypto.randomUUID()}@example.test`
  await login(donor, supporter)
  await expect(donor.getByTestId('save-card')).toHaveCount(0)
  await donor.getByTestId('test-card').click()
  await expect(donor.getByTestId('card-saved')).toBeVisible()
  const { id, title, charityIds } = await publishPledges(donor)
  const report = await donor.request.post('/api/v1/reports', {
    data: { postId: id, reason: 'Please remove private information' },
  })
  expect(report.status()).toBe(201)
  const forbidden = await donor.request.post(`/api/v1/admin/petitions/${id}/completion`, {
    data: { evidence: 'hours' },
  })
  expect(forbidden.status()).toBe(403)
  await signIn(page, 'admin@example.test')
  await navigateTo(page, '/account')
  await page.getByTestId('staff').click()
  await expect(page).toHaveURL('/admin')
  await page.getByTestId('admin-tab').filter({ hasText: 'Overview' }).click()
  await expect(page.getByRole('heading', { name: 'Statement reconciliation' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Payment scan activity' })).toBeVisible()
  await expect(page.getByRole('article').filter({ hasText: 'Statement checks' })).toContainText(
    'Time since last scan',
  )
  await expect(page.getByTestId('work-queue').filter({ hasText: 'Open reports' })).toContainText(
    /[1-9]/,
  )
  await expect(page.getByText('Backlog before the latest 24 hours')).toBeVisible()
  const queues = page.getByTestId('work-queue')
  await expect(queues.filter({ hasText: 'Open processor discrepancies' })).toHaveAttribute(
    'href',
    '/admin?tab=processor',
  )
  await expect(queues.filter({ hasText: 'Unconfirmed payment emails' })).toHaveAttribute(
    'href',
    '/admin?tab=payments&state=review',
  )
  await expect(queues.filter({ hasText: 'Approved grants awaiting transfer' })).toBeVisible()
  await expect(queues.filter({ hasText: 'Transfers awaiting confirmation' })).toBeVisible()
  await page.getByTestId('work-queue').filter({ hasText: 'Awaiting collection' }).click()
  await expect(page).toHaveURL('/admin?tab=petitions')
  const petition = page.getByTestId('staff-petition').filter({ hasText: title })
  await petition.getByTestId('evidence').fill('The park website now lists extended hours.')
  await petition.getByTestId('apply-change').click()
  await petition.getByTestId('confirm-collection').check()
  await petition.getByTestId('apply-change').click()
  await expect(petition).toContainText('Collection requested')
  await waitForSettlement(page, id)
  await page.getByTestId('admin-tab').filter({ hasText: 'Overview' }).click()
  await expect(page.getByRole('heading', { name: 'Payment processing' })).toBeVisible()
  await expect(page.getByRole('article').filter({ hasText: id })).toContainText('Missing statement')
  await navigateTo(donor, '/notifications')
  await expect(donor.getByTestId('pledge-updates')).toContainText('Donation settled')
  await expect(donor.getByTestId('pledge-updates')).toContainText(title)
  await page.getByTestId('admin-tab').filter({ hasText: 'Audit log' }).click()
  const decisions = page.getByTestId('audit-decision').filter({ hasText: id })
  await expect(decisions).toHaveCount(2)
  await expect(decisions.first()).toContainText('Collection requested')
  await expect(decisions.last()).toContainText('Completion approved')
  await expect(decisions.last()).not.toContainText('The park website')
  await page.getByTestId('audit-scope').click()
  await expect(page.getByTestId('audit-scope')).toHaveText('All decisions')
  await expect(decisions).toHaveCount(0)
  await page.getByTestId('admin-tab').filter({ hasText: 'Payments' }).click()
  await page.getByTestId('statement-toggle').click()
  await page.getByTestId('statement-petition').fill(id)
  await page.getByTestId('statement-entries').fill('[]')
  await page.getByTestId('statement-compare').click()
  await expect(page.getByTestId('statement-result')).toContainText('Discrepancies · 2')
  await expect(page.getByTestId('statement-result')).toContainText('Missing from statement')
  await expect(page.getByTestId('statement-result')).toContainText('Charge ID')
  await page.getByTestId('statement-entries').fill('')
  const movements = Array.from({ length: 600 }, (_, i) => ({
    eventReference: `adjustment:fee-${String(i).padStart(4, '0')}`,
    charityId: charityIds[0],
    kind: 'fee',
    usdCents: 1,
  }))
  await page.getByTestId('statement-file').setInputFiles({
    name: 'fees.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(movements)),
  })
  await page.getByTestId('statement-compare').click()
  const result = page.getByTestId('statement-result')
  await expect(result).toContainText('Discrepancies · 602')
  await expect(result).toContainText('adjustment:fee-0249')
  await page.getByTestId('statement-next').click()
  await expect(result).toContainText('adjustment:fee-0250')
  await expect(result).not.toContainText('adjustment:fee-0249')
  await page.getByTestId('statement-next').click()
  await expect(result).toContainText('adjustment:fee-0599')
  await expect(result).toContainText('Missing from statement')
  await expect(page.getByTestId('statement-next')).toHaveCount(0)

  await test.step('Investigate, dismiss and inspect the decision', () => investigate(page, title))

  const nextReport = await donor.request.post('/api/v1/reports', {
    data: { postId: id, reason: 'Additional evidence' },
  })
  expect(nextReport.status()).toBe(201)
  await navigateTo(page, '/admin?tab=reports')
  const reported = page.getByRole('article').filter({ hasText: title })
  await reported.getByTestId('apply-change').filter({ hasText: 'Hide content' }).click()
  await expect(reported).toHaveCount(0)
  const listing: { petitions: unknown[]; accounting: { settledCents: string } } = await (
    await page.request.get('/api/v1/accounting')
  ).json()
  expect(listing.petitions).toContainEqual({ id, title: null, pledgedCents: '2001' })
  expect(BigInt(listing.accounting.settledCents)).toBeGreaterThanOrEqual(2001n)
  await page.getByTestId('admin-tab').filter({ hasText: 'Accounts' }).click()
  await expect(page.getByTestId('user-role').first()).toBeVisible()
  await expect(page.getByTestId('admin-more')).toHaveCount(0)
  await page.getByTestId('admin-tab').filter({ hasText: 'Permissions' }).click()
  await expect(page.getByRole('heading', { name: 'Approve completed petitions' })).toBeVisible()
  await page.getByTestId('account').click()
  await expect(page.getByTestId('payment-receipt')).toHaveCount(0)
  await page.getByTestId('sign-out').click()
  await expect(page.getByTestId('login-name')).toBeVisible()
  await navigateTo(donor, '/account')
  await expect(donor.getByTestId('payment-receipt')).toHaveCount(2)
  await donor.getByTestId('payment-receipt').first().click()
  const download = donor.waitForEvent('download')
  await donor.getByTestId('receipt-pdf').first().click()
  const receipt = await download
  expect(receipt.suggestedFilename()).toMatch(/^funraise-[a-f0-9-]+\.pdf$/u)
  const pdf = await PDFDocument.load(await readFile(await receipt.path()))
  expect(pdf.getTitle()).toBe('Payment receipt')
  expect(pdf.getPageCount()).toBe(1)
  await expect(
    donor.getByText('Sandbox payment. This is not a tax receipt.').filter({ visible: true }),
  ).toHaveCount(1)
})

async function investigate(staffPage: Page, title: string) {
  await navigateTo(staffPage, '/admin?tab=reports')
  const item = staffPage.getByTestId('report-case').filter({ hasText: title })
  await item.getByTestId('investigate').click()
  await expect(staffPage.getByText(/Post investigation/)).toBeVisible()
  await item.getByTestId('select-report').check()
  const button = staffPage.getByTestId('dismiss-selected')
  await expect(button).toBeDisabled()
  await staffPage.getByTestId('confirm-dismiss').check()
  await button.click()
  await expect(item).toHaveCount(0)
  await staffPage.getByRole('link', { name: 'View history' }).click()
  await expect(item).toContainText('Dismissed')
  await expect(item.getByTestId('select-report')).toHaveCount(0)
}
