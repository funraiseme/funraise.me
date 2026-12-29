import { expect } from '@playwright/test'
import { test } from './helpers/test'
import { navigateTo } from './helpers/hydration'

test('Spanish petition milestones and sharing use a clean localized URL', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', {
      value: async (data: ShareData) => {
        document.title = String(data.url)
      },
    })
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async () => {
          throw new Error('Unavailable')
        },
      },
    })
  })
  await navigateTo(page, '/es')
  await page
    .getByRole('article', { name: /Pine & Peak/ })
    .getByTestId('read-post')
    .click()
  const panel = page.getByTestId('petition-progress')
  await expect(panel).toContainText('Próximo hito')
  const url = page.url()
  await navigateTo(page, `${url}&tracking=discard`)
  await page.getByTestId('share-petition').click()
  await expect(page).toHaveTitle(url)
  await page.getByTestId('copy-petition').click()
  await expect(panel.getByRole('status')).toHaveText(url)
})
