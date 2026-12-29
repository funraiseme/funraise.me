import { navigateTo, reloadPage } from './helpers/hydration'
import { test } from './helpers/test'
import { expect } from '@playwright/test'

test('read the fulfillment terms and switch languages while discussing petitions', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 840 })
  await navigateTo(page, '/')
  await expect(page.getByRole('main')).toHaveCount(1)
  await expect(page).toHaveTitle('Petitions · funraise.me')
  await expect(page.getByTestId('petitions')).toHaveAttribute('aria-current', 'page')
  await page
    .getByRole('article', { name: /Pine & Peak/ })
    .getByTestId('proof-details')
    .click()
  await expect(page.getByText(/must hold a free repair day/)).toBeVisible()
  await page.getByRole('link', { name: 'Discussions' }).click()
  await expect(page).toHaveURL('/?view=discussions')
  await expect(page.getByTestId('discussions')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { name: /repair program/ })).toBeVisible()
  await page.getByRole('link', { name: 'Español' }).click()
  await expect(page).toHaveURL('/es?view=discussions')
  await expect(page).toHaveTitle('Debates · funraise.me')
  await expect(page.getByTestId('language')).toHaveAttribute('href', '/?view=discussions')
  await page.getByRole('link', { name: 'Peticiones' }).click()
  await expect(page).toHaveURL('/es')
  await page
    .getByRole('article', { name: /Bayline Ferries/ })
    .getByTestId('proof-details')
    .click()
  await expect(page.getByText(/Cada ferry/)).toBeVisible()
  await expect(
    page.getByRole('article', { name: /Bayline Ferries/ }).getByText(/Funraise recibe tu donación/),
  ).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  )
  await expect(page.locator('html')).toHaveAttribute('lang', 'es')
  expect((await page.consoleMessages()).filter(message => message.type() === 'error')).toHaveLength(
    0,
  )
})

test('pledges to different charities on the same petition stay separate across languages', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await navigateTo(page, '/')
  const repair = page.getByRole('article', { name: /Pine & Peak/ })
  await expect(repair.getByText(/Your donation goes to Funraise/)).toBeVisible()
  await expect(repair.getByTestId('beneficiary')).toHaveCount(2)
  const review = repair.getByTestId('pledge-review')
  await repair.getByTestId('pledge-amount').fill('17.53')
  await expect(review).toContainText('Choose a charity')
  await repair.getByRole('radio', { name: /Evergreen Trails/ }).check()
  await expect(review).toHaveText('Your pledge · $17.53 · Evergreen Trails')
  await repair.getByRole('radio', { name: /Repair Together/ }).check()
  await expect(repair.getByTestId('pledge-confirm')).toHaveAccessibleDescription(
    'Your pledge · $17.53 · Repair Together',
  )
  const submitted = page.waitForRequest('**/api/v1/petitions/*/pledges')
  await repair.getByTestId('pledge-confirm').click()
  const request = await submitted
  expect(request.method()).toBe('POST')
  expect(request.postDataJSON()).toStrictEqual({
    charityId: await repair.getByRole('radio', { name: /Repair Together/ }).inputValue(),
    usdCents: 1753,
  })
  await expect(repair.getByRole('status')).toContainText('Pledge saved')
  await expect(repair.getByRole('radio', { name: /Repair Together/ })).toBeDisabled()
  await expect(repair.getByText(/Your test pledge/)).toContainText('$17.53')
  await expect(repair.getByRole('radio', { name: /Evergreen Trails/ })).toBeEnabled()
  await expect(review).toContainText('Choose a charity')
  await expect(repair.getByTestId('pledge-amount')).toHaveValue('')
  await page.getByTestId('language').click()
  await expect(page).toHaveURL('/es')
  await expect(repair.getByRole('radio', { name: /Repair Together/ })).toBeDisabled()
  await repair.getByRole('radio', { name: /Evergreen Trails/ }).check()
  await expect(repair.getByTestId('pledge-amount')).toHaveAttribute('placeholder', '25,00')
  await repair.getByTestId('pledge-amount').fill('9,25')
  await expect(review).toHaveText(/Tu compromiso · 9,25.* · Evergreen Trails/)
  expect(await repair.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await repair.getByTestId('pledge-confirm').click()
  await expect(repair.getByRole('status')).toContainText('Compromiso guardado')
  await expect(repair.getByTestId('pledge-confirm')).toHaveCount(0)
  await reloadPage(page)
  await expect(repair.getByText(/Tu compromiso de prueba/)).toHaveCount(2)
  await expect(repair.getByText(/Tu compromiso de prueba · 9,25/)).toBeVisible()
  await expect(repair.getByText(/Tu compromiso de prueba · 17,53/)).toBeVisible()
  const coast = page.getByRole('article', { name: /Bayline Ferries/ })
  await expect(coast.getByRole('radio', { name: /The Blue Bay Fund/ })).toBeChecked()
  await expect(coast.getByTestId('pledge-confirm')).toBeEnabled()
})

test('a zero-dollar pledge leaves the single charity available', async ({ page }) => {
  await navigateTo(page, '/')
  const coast = page.getByRole('article', { name: /Bayline Ferries/ })
  await coast.getByTestId('pledge-amount').fill('0.00')
  await coast.getByTestId('pledge-confirm').click()
  await expect(coast.getByRole('alert')).toContainText('Check the charity and amount')
  await expect(coast.getByTestId('pledge-confirm')).toBeEnabled()
  await expect(coast.getByTestId('pledge-amount')).toBeFocused()
  await expect(coast.getByTestId('pledge-amount')).toHaveAccessibleDescription(/at least \$0.01/)
  await coast.getByTestId('pledge-amount').fill('0.01')
  await expect(coast.getByRole('alert')).toHaveCount(0)
  await expect(coast.getByTestId('pledge-review')).toHaveText(
    'Your pledge · $0.01 · The Blue Bay Fund',
  )
  await coast.getByTestId('pledge-confirm').click()
  await expect(coast.getByText(/Your test pledge/)).toContainText('$0.01')
  await expect(coast.getByTestId('pledge-confirm')).toHaveCount(0)
})

test('the pledge guide fits a narrow screen in both languages', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 })
  await navigateTo(page, '/')
  const menu = page.getByTestId('menu-toggle')
  await expect(menu).toHaveAttribute('aria-expanded', 'false')
  await menu.click()
  await expect(page.getByTestId('ledger')).toBeVisible()
  await menu.click()
  await expect(page.getByTestId('ledger')).toBeHidden()
  const guide = page.getByTestId('pledge-guide')
  await guide.click()
  await expect(page.getByText('Track the outcome')).toBeVisible()
  await expect(page.getByText(/If the deadline passes first/)).toBeVisible()
  expect(await page.locator('html').evaluate(root => root.scrollWidth <= root.clientWidth)).toBe(
    true,
  )
  await guide.click()
  await page.getByTestId('language').click()
  await expect(guide).toHaveText('Cómo funcionan los compromisos')
  await guide.click()
  await expect(page.getByText('Sigue el resultado')).toBeVisible()
  expect(await page.locator('html').evaluate(root => root.scrollWidth <= root.clientWidth)).toBe(
    true,
  )
  await page.getByRole('link', { name: /Consultar las condiciones/ }).click()
  await expect(page).toHaveURL('/terms?lang=es')
})

test('a broken feed link recovers the original view and language', async ({ page }) => {
  await navigateTo(page, '/es?view=discussions&cursor=broken')
  await expect(page.getByRole('main').getByRole('alert')).toContainText('ya no es válido')
  await page.getByTestId('recover-page').click()
  await expect(page).toHaveURL('/es?view=discussions')
  await expect(page.getByTestId('discussions')).toHaveAttribute('aria-current', 'page')
})
