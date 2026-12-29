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
  const link = page.getByRole('article', { name: /Pine & Peak/ }).getByTestId('read-post')
  await expect(link).toHaveAttribute('href', /^\/posts\/[a-f0-9-]+\?lang=es$/u)
  const path = await link.getAttribute('href')
  const url = new URL(String(path), page.url()).href
  await navigateTo(page, `${path}&tracking=discard`)
  const panel = page.getByTestId('petition-progress')
  await expect(panel).toContainText('Próximo hito')
  await page.getByTestId('share-petition').click()
  await expect(page).toHaveTitle(url)
  await page.getByTestId('copy-petition').click()
  await expect(panel.getByRole('status')).toHaveText(url)
})
