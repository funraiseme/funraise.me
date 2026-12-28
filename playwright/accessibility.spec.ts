import { AxeBuilder } from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'
import { navigateTo } from './helpers/hydration'
import { test } from './helpers/test'

async function scan(page: Page, path: string) {
  await navigateTo(page, path)
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  return violations.map(({ id, nodes }) => ({ id, targets: nodes.map(node => node.target) }))
}

test('English and Spanish feeds pass automated accessibility checks', async ({ page }) => {
  expect(await scan(page, '/')).toStrictEqual([])
  expect(await scan(page, '/es')).toStrictEqual([])
})

test('account and public accounting pass automated accessibility checks', async ({ page }) => {
  expect(await scan(page, '/account')).toStrictEqual([])
  expect(await scan(page, '/accounting')).toStrictEqual([])
})
