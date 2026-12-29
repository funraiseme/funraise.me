import { AxeBuilder } from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'
import { navigateTo } from './hydration'

export async function scan(page: Page, path: string) {
  await navigateTo(page, path)
  return scanCurrentPage(page)
}

export async function scanCurrentPage(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  return violations.map(({ id, nodes }) => ({ id, targets: nodes.map(node => node.target) }))
}

export async function checkMemberAccessibility(page: Page) {
  expect(await scan(page, '/account')).toStrictEqual([])
  await expect(page.getByTestId('sign-out')).toBeVisible()
  expect(await scan(page, '/notifications')).toStrictEqual([])
  await expect(page.getByTestId('save-preferences')).toBeVisible()
}

export async function checkAdminAccessibility(page: Page) {
  expect(await scan(page, '/admin?tab=charity')).toStrictEqual([])
  await expect(page.getByTestId('eligibility-filter')).toBeVisible()
  expect(await scan(page, '/admin?tab=payments')).toStrictEqual([])
  await expect(page.getByTestId('statement-toggle')).toBeVisible()
  expect(await scan(page, '/admin?tab=audit&lang=es')).toStrictEqual([])
  await expect(page.getByTestId('admin-tab').filter({ hasText: /Auditoría/i })).toHaveAttribute(
    'aria-current',
    'page',
  )
}
