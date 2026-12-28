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
  await navigateTo(page, '/')
  const repair = page.getByRole('article', { name: /Pine & Peak/ })
  await expect(repair.getByText(/Your donation goes to Funraise/)).toBeVisible()
  await expect(repair.getByTestId('beneficiary')).toHaveCount(2)
  await repair.getByRole('radio', { name: /Repair Together/ }).check()
  await repair.getByTestId('pledge-amount').fill('17.53')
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
  await page.getByTestId('language').click()
  await expect(page).toHaveURL('/es')
  await expect(repair.getByRole('radio', { name: /Repair Together/ })).toBeDisabled()
  await repair.getByRole('radio', { name: /Evergreen Trails/ }).check()
  await repair.getByTestId('pledge-amount').fill('9,25')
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
  await coast.getByTestId('pledge-amount').fill('0.01')
  await coast.getByTestId('pledge-confirm').click()
  await expect(coast.getByText(/Your test pledge/)).toContainText('$0.01')
  await expect(coast.getByTestId('pledge-confirm')).toHaveCount(0)
})
