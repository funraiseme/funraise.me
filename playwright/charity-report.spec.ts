import { json, text } from 'node:stream/consumers'
import { expect } from '@playwright/test'
import { test } from './helpers/test'
import { navigateTo } from './helpers/hydration'

test('charity profiles connect beneficiary petitions with public reports and localized downloads', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await navigateTo(page, '/accounting?id=019d1100-0000-7000-8000-000000000005')
  await page.getByTestId('accounted-charity').filter({ hasText: 'Repair Together' }).click()
  await expect(page.getByRole('heading', { name: 'Repair Together' })).toBeVisible()
  await expect(page.getByTestId('charity-petition').first()).toBeVisible()
  await expect(page.getByTestId('charity-active-list')).toHaveAttribute('href', /view=active$/)
  await page.getByTestId('charity-reviews').click()
  await expect(page.getByTestId('reviews')).toHaveAttribute('aria-current', 'page')
  await page.getByTestId('charity-report').click()
  await expect(page.getByRole('heading', { name: 'All-time totals' })).toBeVisible()
  await page.getByTestId('beneficiary-active').click()
  await expect(page.getByTestId('beneficiary-active')).toHaveAttribute('aria-current', 'page')
  await expect(
    page.getByTestId('beneficiary-post').filter({ hasText: 'Pine & Peak' }),
  ).toBeVisible()
  await page.getByTestId('beneficiary-all').click()
  await expect(page.getByTestId('beneficiary-all')).toHaveAttribute('aria-current', 'page')
  await page.getByTestId('language').click()
  await expect(page.getByRole('heading', { name: 'Totales históricos' })).toBeVisible()
  const csv = page.waitForEvent('download')
  await page.getByTestId('charity-csv').click()
  expect(await text(await (await csv).createReadStream())).toContain(',Repair Together,')
  const ready = page.waitForEvent('download')
  await page.getByTestId('charity-download').click()
  const report = await ready
  const amount = expect.stringMatching(/^-?\d+$/u)
  expect(await json(await report.createReadStream())).toStrictEqual({
    scope: 'charity',
    period: 'lifetime',
    currency: 'USD',
    testLedger: true,
    charityId: '019d1100-0000-7000-8000-000000000003',
    charityName: 'Repair Together',
    petitionCount: expect.any(Number),
    totals: {
      pledgedCents: amount,
      pendingCents: amount,
      declinedCents: amount,
      uncertainCents: amount,
      settledCents: amount,
      payoutsCents: amount,
      feesCents: amount,
      refundsCents: amount,
      disputesCents: amount,
      balanceCents: amount,
    },
  })
  await expect(page.getByTestId('beneficiary-profile')).toHaveAttribute('href', /\?lang=es$/)
  await expect(page.getByTestId('beneficiary-breakdown').first()).toBeVisible()
})
