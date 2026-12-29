import { scan, scanCurrentPage } from './helpers/accessibility'
import { navigateTo } from './helpers/hydration'
import { expect, type Page } from '@playwright/test'
import { test } from './helpers/test'

test('English and Spanish feeds pass automated accessibility checks', async ({ page }) => {
  expect(await scan(page, '/')).toStrictEqual([])
  expect(await scan(page, '/es')).toStrictEqual([])
})

test('account and public accounting pass automated accessibility checks', async ({ page }) => {
  expect(await scan(page, '/account')).toStrictEqual([])
  expect(await scan(page, '/accounting')).toStrictEqual([])
})

async function checkNarrowNavigation(page: Page, locale: 'en' | 'es') {
  const es = locale === 'es'
  await page.setViewportSize({ width: 320, height: 760 })
  await navigateTo(page, es ? '/es' : '/')
  const skip = page.getByTestId('skip-content')
  await expect(skip).toHaveAccessibleName(es ? 'Saltar al contenido' : 'Skip to content')
  await skip.focus()
  await expect(skip).toBeInViewport()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main')).toBeFocused()

  const menu = page.getByTestId('menu-toggle')
  const search = page.getByTestId('search')
  await expect(menu).toHaveAccessibleName(es ? 'Menú' : 'Menu')
  await menu.press('Enter')
  await expect(menu).toHaveAttribute('aria-expanded', 'true')
  await expect(search).toBeVisible()
  await search.press('Escape')
  await expect(menu).toBeFocused()
  await expect(menu).toHaveAttribute('aria-expanded', 'false')
  await expect(search).toBeHidden()
  await page.keyboard.press('Space')
  await expect(search).toBeVisible()
  await search.press('Enter')
  await expect(page).toHaveURL(es ? '/search?lang=es' : '/search')
  await expect(menu).toHaveAttribute('aria-expanded', 'false')
  await menu.press('Enter')
  await expect(search).toHaveAttribute('aria-current', 'page')
  await expect(search).toBeInViewport()
  expect(await scanCurrentPage(page)).toStrictEqual([])
  await search.press('Escape')
  await page.getByTestId('terms-link').press('Enter')
}

test('keyboard users can skip navigation and dismiss the English menu', async ({ page }) => {
  await checkNarrowNavigation(page, 'en')
  await expect(page).toHaveURL('/terms')
  await expect(page).toHaveTitle('Terms of service · funraise.me')
  expect(await scanCurrentPage(page)).toStrictEqual([])
})

test('keyboard users can skip navigation and dismiss the Spanish menu', async ({ page }) => {
  await checkNarrowNavigation(page, 'es')
  await expect(page).toHaveURL('/terms?lang=es')
  await expect(page).toHaveTitle('Condiciones de uso · funraise.me')
  expect(await scanCurrentPage(page)).toStrictEqual([])
})

test('keyboard charity changes update the Spanish pledge confirmation and error description', async ({
  page,
}) => {
  await navigateTo(page, '/es')
  const repair = page.getByRole('article', { name: /Pine & Peak/ })
  const trails = repair.getByRole('radio', { name: /Evergreen Trails/ })
  const together = repair.getByRole('radio', { name: /Repair Together/ })
  const amount = repair.getByTestId('pledge-amount')
  const confirm = repair.getByTestId('pledge-confirm')
  await amount.fill('12,75')
  await trails.press('Space')
  await expect(confirm).toHaveAccessibleDescription(/Tu compromiso · 12,75.*Evergreen Trails/)
  await page.keyboard.press('ArrowDown')
  await expect(together).toBeFocused()
  await expect(together).toBeChecked()
  await expect(trails).not.toBeChecked()
  await expect(confirm).toHaveAccessibleDescription(/Tu compromiso · 12,75.*Repair Together/)
  await amount.fill('0,00')
  await amount.press('Enter')
  await expect(amount).toBeFocused()
  await expect(amount).toHaveAttribute('aria-invalid', 'true')
  await expect(amount).toHaveAccessibleDescription(/al menos 0,01 USD/)
  await amount.fill('0,01')
  await expect(amount).toHaveAttribute('aria-invalid', 'false')
  await expect(amount).toHaveAccessibleDescription('')
  await expect(confirm).toHaveAccessibleDescription(/Tu compromiso · 0,01.*Repair Together/)
})
