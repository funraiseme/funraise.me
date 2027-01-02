import { expect, type Page } from '@playwright/test'

export async function waitForSettlement(page: Page, id: string) {
  await expect
    .poll(async () => {
      const response = await page.request.get(`/api/v1/payments/accounting/${id}`)
      const { accounting }: { accounting: { charities: { settledCents: string }[] } } =
        await response.json()
      return accounting.charities
        .map(row => row.settledCents)
        .toSorted((a, b) => a.localeCompare(b))
    })
    .toStrictEqual(['1000', '1001'])
}
