import { waitForSettlement } from './helpers/admin-grants'
import { publishPledges } from './helpers/publish-pledges'
import { PDFDocument } from 'pdf-lib'
import { readFile } from 'node:fs/promises'
import { signIn } from './helpers/sign-in'
import { seedPaymentHolds } from './helpers/payment-holds'
import { navigateTo, reloadPage } from './helpers/hydration'
import { test } from './helpers/test'
import { expect, type Locator, type Page } from '@playwright/test'

// Keep bank confirmations out of browser traces.
test.use({ trace: 'off' })

test('another administrator must release each payment hold and review the grant', async ({
  page,
  staffPage: reviewer,
}) => {
  await signIn(page, 'admin@example.test')
  await signIn(reviewer, 'reviewer@example.test')
  const card = await reviewer.request.post('/api/v1/payments/cards', {
    data: { nonce: 'fake-valid-nonce' },
  })
  expect(card.ok()).toBe(true)
  const { id, charityIds } = await publishPledges(reviewer)
  const path = `/api/v1/admin/petitions/${id}`
  const approved = await page.request.post(`${path}/completion`, {
    data: { evidence: 'Park hours published' },
  })
  expect(approved.ok()).toBe(true)
  const collection = await page.request.post(`${path}/collection`, { data: {} })
  expect(collection.ok()).toBe(true)
  await waitForSettlement(page, id)
  await seedPaymentHolds(id, charityIds[1])
  await navigateTo(page, '/admin?tab=payments')
  async function selectFilter(label: string) {
    const tab = page.getByTestId('payment-filter').filter({ hasText: label })
    await tab.click()
    await expect(tab).toHaveAttribute('aria-current', 'page')
  }
  await selectFilter('Review queue')
  await selectFilter('Disputes')
  const charge = page.getByRole('article').filter({
    has: page.locator(`a[href="/accounting?id=${id}"]`),
  })
  await expect(charge.getByTestId('grant-amount')).toHaveCount(0)
  async function requestRelease(name: string, reference: string) {
    const hold = charge.getByRole('region', { name })
    await hold.getByTestId('release-verification').fill(reference)
    await hold.getByTestId('release-request').click()
    await expect(hold.getByTestId('release-reference')).toHaveText(reference)
    await expect(hold.getByTestId('release-approve')).toHaveCount(0)
    return hold
  }
  await charge.getByTestId('notice-decision').selectOption('accepted')
  await charge.getByTestId('notice-verification').fill('verified-acceptance')
  await charge.getByTestId('notice-confirm').click()
  await expect(charge).toContainText('Email accepted')
  const dispute = await requestRelease('Dispute hold', 'case-draft')
  await dispute.getByTestId('release-cancel').click()
  await requestRelease('Dispute hold', 'case-reviewed')
  await selectFilter('Refund review')
  const draft = await requestRelease('Refund hold', 'refund-draft')
  await draft.getByTestId('release-cancel').click()
  const refund = await requestRelease('Refund hold', 'refund-reviewed')
  await expect(refund.getByTestId('verified-refunds')).toContainText('$0.00')
  const totals = await page.request.get(`/api/v1/payments/accounting/${id}`)
  expect(totals.ok()).toBe(true)
  expect(await totals.text()).not.toMatch(/case-reviewed|refund-reviewed/u)
  await selectFilter('Settled')
  await expect(page.getByTestId('payment-public').first()).toBeVisible()
  await expect(page.getByTestId('payment-next')).toHaveCount(0)
  const grant = page
    .getByRole('article')
    .filter({ hasText: 'Evergreen Trails' })
    .filter({
      has: page.locator(`a[href="/accounting?id=${id}"]`),
    })
  await grant.getByTestId('grant-amount').fill('1.50')
  await grant.getByTestId('grant-verification').fill('verification-6')
  await grant.getByTestId('grant-request').click()
  await grant.getByTestId('grant-cancel').click()
  await grant.getByTestId('grant-amount').fill('2.50')
  await grant.getByTestId('grant-verification').fill('verification-7')
  await grant.getByTestId('grant-request').click()
  await expect(grant.getByTestId('grant-id')).toBeVisible()
  await expect(grant.getByTestId('grant-approve')).toHaveCount(0)
  const grantId = await grant.getByTestId('grant-id').innerText()
  await navigateTo(reviewer, '/admin?tab=payments&state=settled&lang=es')
  const held = reviewer
    .getByRole('article')
    .filter({ hasText: 'Repair Together' })
    .filter({
      has: reviewer.locator(`a[href="/accounting?id=${id}&lang=es"]`),
    })
  const pendingRefund = held.getByRole('region', { name: 'Retención por reembolso' })
  await expect(pendingRefund.getByTestId('release-reference')).toHaveText('refund-reviewed')
  await expect(pendingRefund.getByTestId('verified-refunds')).toContainText('0,00')
  await pendingRefund.getByTestId('release-approve').click()
  await expect(pendingRefund).toHaveCount(0)
  await expect(held.getByTestId('grant-amount')).toHaveCount(0)
  const pendingDispute = held.getByRole('region', { name: 'Retención por disputa' })
  await expect(pendingDispute.getByTestId('release-reference')).toHaveText('case-reviewed')
  await pendingDispute.getByTestId('release-approve').click()
  await expect(held.getByTestId('grant-amount')).toBeVisible()
  await expect(pendingDispute).toHaveCount(0)
  const reviewed = reviewer.getByRole('article').filter({ hasText: grantId })
  await reviewed.getByTestId('grant-approve').click()
  await expect(reviewed.getByTestId('grant-approved')).toBeVisible()
  await reviewer.getByTestId('admin-tab').filter({ hasText: 'Subvenciones' }).click()
  const summary = reviewer.getByRole('article').filter({
    has: reviewer.locator(
      `a[href="/admin?tab=payments&state=grants&charity=${charityIds[0]}&lang=es"]`,
    ),
  })
  await expect(summary).toContainText('Aprobado sin pago registrado')
  await expect(summary).toContainText('2,50')
  await summary.getByTestId('review-allocations').click()
  await expect(reviewed.getByTestId('grant-approved')).toBeVisible()
  await expect(held).toHaveCount(0)
  await reviewTransfer(page, reviewer, grant, reviewed, grantId)
})

async function reviewTransfer(
  page: Page,
  reviewer: Page,
  grant: Locator,
  reviewed: Locator,
  grantId: string,
) {
  await reloadPage(page)
  await grant.getByTestId('grant-reference').fill('another-reservation')
  const reference = `transfer-${grantId}`
  await reviewed.getByTestId('grant-reference').fill(reference)
  await reviewed.getByTestId('grant-start').click()
  await expect(reviewed.getByTestId('grant-transfer')).toHaveText(reference)
  await expect(reviewed.getByTestId('grant-cancel')).toHaveCount(0)
  await expect(reviewed.getByTestId('grant-start')).toHaveCount(0)
  const reason = 'El banco rechazó la transferencia.'
  const pdf = await PDFDocument.create()
  pdf.addPage().drawText('Synthetic bank confirmation: no money moved')
  const buffer = Buffer.from(await pdf.save())
  const upload = { name: 'confirmation.pdf', mimeType: 'application/pdf' }
  await reviewed.getByTestId('grant-release-open').click()
  await reviewed.getByTestId('grant-release-reason').fill(`  ${reason}  `)
  const confirm = reviewed.getByTestId('grant-release-confirm')
  await expect(confirm).not.toBeChecked()
  await confirm.check()
  const file = reviewed.getByTestId('grant-release-file')
  await file.setInputFiles({ ...upload, buffer: Buffer.alloc(1024 * 1024 + 1) })
  const release = reviewed.getByTestId('grant-release-submit')
  await release.click()
  await expect(reviewed.getByRole('alert')).toContainText('PDF de hasta 1 MiB')
  await file.setInputFiles({ ...upload, buffer })
  await release.click()
  await expect(reviewed).toHaveCount(0)

  // The old tab must still warn after refresh replaces the reservation with a new request form.
  await grant.getByTestId('grant-start').click()
  await expect(grant.getByTestId('grant-amount')).toBeVisible()
  await expect(grant.getByRole('alert')).toContainText('Do not send funds')

  await reviewer.getByTestId('admin-tab').filter({ hasText: 'Auditoría' }).click()
  const record = reviewer
    .getByTestId('audit-decision')
    .filter({ hasText: grantId })
    .filter({ hasText: 'Transferencia sin pago liberada' })
  const download = reviewer.waitForEvent('download')
  await record.getByTestId('grant-evidence-download').click()
  const evidence = await download
  expect(evidence.suggestedFilename()).toBe(`funraise-grant-${grantId}.pdf`)
  expect((await readFile(await evidence.path())).equals(buffer)).toBe(true)
  await expect(record).toContainText(reference)
  await expect(record).toContainText(reason)
}
