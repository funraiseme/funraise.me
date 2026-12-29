import { scan } from './helpers/accessibility'
import { expect } from '@playwright/test'
import { test } from './helpers/test'

test('English and Spanish feeds pass automated accessibility checks', async ({ page }) => {
  expect(await scan(page, '/')).toStrictEqual([])
  expect(await scan(page, '/es')).toStrictEqual([])
})

test('account and public accounting pass automated accessibility checks', async ({ page }) => {
  expect(await scan(page, '/account')).toStrictEqual([])
  expect(await scan(page, '/accounting')).toStrictEqual([])
})
