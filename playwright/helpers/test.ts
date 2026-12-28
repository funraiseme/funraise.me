import { test as base, withMonitoredPage, type Page } from '@vouchington/playwright'

export const test = base.extend<{ staffPage: Page }>({
  staffPage: async ({ browser }, use, testInfo) => {
    await withMonitoredPage(browser, testInfo, use)
  },
})
