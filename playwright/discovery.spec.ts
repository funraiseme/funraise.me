import { expect } from '@playwright/test'
import { test } from './helpers/test'
import { navigateTo } from './helpers/hydration'

test('search keeps result types separate and preserves the selected language', async ({ page }) => {
  await navigateTo(page, '/search')
  await expect(page.getByTestId('search')).toHaveAttribute('href', '/search')
  await page.getByTestId('search-query').fill('repair')
  await page.getByTestId('run-search').click()
  await expect(page).toHaveURL(/[?&]q=repair(?:&|$)/u)
  const hits = page.getByTestId('search-result')
  await expect(hits.filter({ hasText: 'Pine & Peak' })).toHaveCount(1)
  await page.getByTestId('search-kind').selectOption('discussion')
  await page.getByTestId('run-search').click()
  await expect(hits.filter({ hasText: 'repair program' })).toHaveCount(1)
  await page.getByTestId('search-kind').selectOption('charity')
  await page.getByTestId('run-search').click()
  await expect(hits.filter({ hasText: 'Repair Together' })).toHaveCount(1)
  await expect(page.locator('html')).toHaveAttribute('data-hydrated', 'true')
  await page.getByTestId('language').click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'es')
  const documentUrl = await page.evaluate(() => performance.getEntriesByType('navigation')[0].name)
  expect(new URL(documentUrl).searchParams.get('lang')).toBe('es')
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
  await navigateTo(page, '/?lang=es')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Dona cuando haya un cambio.')
  await expect(page).toHaveTitle('Peticiones · funraise.me')
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/es$/)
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

test('readers filter trending petitions by topic and explore the author’s public posts', async ({
  page,
}) => {
  await navigateTo(page, '/search')
  await page.getByTestId('search-query').fill('repair')
  await page.getByTestId('search-sort').selectOption('trending')
  await page.getByTestId('search-category').selectOption('person')
  await page.getByTestId('run-search').click()
  await expect(page.getByText('No matches. Try different keywords.')).toBeVisible()
  await page.getByTestId('search-category').selectOption('brand')
  await page.getByTestId('run-search').click()
  await expect(page.getByTestId('search-sort')).toHaveValue('trending')
  await page.getByTestId('search-result').filter({ hasText: 'Pine & Peak' }).click()
  await page.getByTestId('post-author').click()
  await expect(page).toHaveURL('/people/019d1100-0000-7000-8000-000000000001')
  await expect(page.getByRole('heading', { name: 'River' })).toBeVisible()
  const summary = page.getByRole('region', { name: 'Across public petitions' })
  await expect(summary.getByText('Distinct supporters')).toBeVisible()
  await expect(summary.getByText('Gross donations settled')).toBeVisible()
  const contributions = page.getByTestId('member-contribution')
  await expect(contributions.filter({ hasText: 'Pine & Peak' })).toBeVisible()
  await page
    .getByRole('article')
    .filter({ hasText: 'Pine & Peak' })
    .getByTestId('member-petition-report')
    .click()
  await expect(page.getByRole('heading', { name: 'Petition activity' })).toBeVisible()
  await page.goBack()
  await page.getByTestId('member-tab').filter({ hasText: 'Discussions' }).click()
  await expect(summary).toHaveCount(0)
  await expect(contributions.filter({ hasText: 'repair program' })).toBeVisible()
  await page.getByTestId('member-tab').filter({ hasText: 'Replies' }).click()
  await expect(page.getByText('No public activity in this section yet.')).toBeVisible()
  await page.getByTestId('language').click()
  await expect(page.getByTestId('member-tab').filter({ hasText: 'Respuestas' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await page.getByTestId('member-tab').filter({ hasText: 'Peticiones' }).click()
  await expect(
    page.getByRole('region', { name: 'Peticiones públicas' }).getByText('Personas únicas'),
  ).toBeVisible()
})
