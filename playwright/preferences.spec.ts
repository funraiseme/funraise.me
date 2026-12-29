import { checkMemberAccessibility } from './helpers/accessibility'
import { signIn } from './helpers/sign-in'
import { test } from './helpers/test'
import { expect } from '@playwright/test'

test('deadline emails require explicit consent and can be disabled across languages', async ({
  page,
}) => {
  await signIn(page, `${crypto.randomUUID()}@example.test`)

  await test.step('Check accessibility of account and preferences', () =>
    checkMemberAccessibility(page))

  const reminders = page.getByTestId('deadline-reminders')
  const expirations = page.getByTestId('deadline-expirations')
  const save = page.getByTestId('save-preferences')
  await expect(reminders).not.toBeChecked()
  await expect(expirations).not.toBeChecked()
  await reminders.check()
  await expirations.check()
  await save.click()
  await expect(page.getByText('Preferences saved.')).toBeVisible()
  await page.getByTestId('language').click()
  await expect(save).toHaveAccessibleName('Guardar preferencias')
  await expect(reminders).toBeChecked()
  await expect(expirations).toBeChecked()
  await reminders.uncheck()
  await save.click()
  await expect(page.getByText('Preferencias guardadas.')).toBeVisible()
  await page.getByTestId('language').click()
  await expect(save).toHaveAccessibleName('Save preferences')
  await expect(reminders).not.toBeChecked()
  await expect(expirations).toBeChecked()
})
