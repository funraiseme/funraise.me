import { expect, type Page } from '@playwright/test'
import { navigateTo as navigate } from '@vouchington/playwright'

async function waitForHydration(page: Page) {
  await expect(page.locator('html')).toHaveAttribute('data-hydrated', 'true')
}

export async function navigateTo(page: Page, path: string) {
  await navigate(page, path)
  await waitForHydration(page)
}

export async function reloadPage(page: Page) {
  await page.reload()
  await waitForHydration(page)
}
