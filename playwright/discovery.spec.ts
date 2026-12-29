import { expect } from '@playwright/test'
import { test } from './helpers/test'
import { navigateTo } from './helpers/hydration'

test('search keeps result types separate and preserves the selected language', async ({ page }) => {
  await navigateTo(page, '/search')
  await expect(page.getByTestId('search')).toHaveAttribute('href', '/search')
  await page.getByTestId('search-query').fill('repair')
  await page.getByTestId('run-search').click()
  const hits = page.getByTestId('search-result')
  await expect(hits.filter({ hasText: 'Pine & Peak' })).toHaveCount(1)
  await page.getByTestId('search-kind').selectOption('discussion')
  await page.getByTestId('run-search').click()
  await expect(hits.filter({ hasText: 'repair program' })).toHaveCount(1)
  await page.getByTestId('search-kind').selectOption('charity')
  await page.getByTestId('run-search').click()
  await expect(hits.filter({ hasText: 'Repair Together' })).toHaveCount(1)
  await page.getByTestId('language').click()
  await expect(page.getByTestId('search-kind')).toHaveValue('charity')
  await expect(page.getByTestId('search-query')).toHaveValue('repair')
  await expect(page.getByTestId('terms-link')).toHaveAttribute('href', '/terms?lang=es')
  await page.getByTestId('search-kind').selectOption('topic')
  await page.getByTestId('search-query').fill('Bayline')
  await page.getByTestId('run-search').click()
  await hits.filter({ hasText: 'Bayline Ferries' }).click()
  await expect(page.getByRole('heading', { name: 'Bayline Ferries', exact: true })).toBeVisible()
  await expect(page).toHaveTitle('Bayline Ferries · funraise.me')
})

test('only public pages expose localized discovery links and social metadata', async ({ page }) => {
  const path = '/posts/019d1100-0000-7000-8000-000000000005'
  const sitemap = await page.request.get('/sitemap.xml')
  expect(sitemap.status()).toBe(200)
  const xml = await sitemap.text()
  expect(xml).toContain(`${path}?lang=es`)
  expect(xml).not.toContain('/admin')
  const robots = await page.request.get('/robots.txt')
  expect(await robots.text()).toContain('/sitemap.xml')
  await navigateTo(page, path)
  await expect(page).toHaveTitle('Ask Pine & Peak to offer free gear repairs · funraise.me')
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    'content',
    'Ask Pine & Peak to offer free gear repairs',
  )
  await expect(page.locator('meta[itemprop="name"]')).toHaveAttribute(
    'content',
    'Ask Pine & Peak to offer free gear repairs',
  )
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    new RegExp(`${path}$`),
  )
  await navigateTo(page, '/account')
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/)
})
