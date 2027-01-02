import { checkMemberAccessibility } from './helpers/accessibility'
import { signIn } from './helpers/sign-in'
import { test } from './helpers/test'
import { navigateTo, reloadPage } from './helpers/hydration'
import { expect, type Page } from '@playwright/test'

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
  await expect(page).toHaveURL('/notifications?lang=es')
  const inbox = await page.request.get('/api/v1/notifications')
  expect(await inbox.json()).toMatchObject({ preferences: { reminders: true, expirations: true } })
  await expect(reminders).toBeChecked()
  await expect(expirations).toBeChecked()
  await reminders.uncheck()
  await save.click()
  await expect(page.getByText('Preferencias guardadas.')).toBeVisible()
  await page.getByTestId('language').click()
  await expect(save).toHaveAccessibleName('Save preferences')
  await expect(reminders).not.toBeChecked()
  await expect(expirations).toBeChecked()

  await test.step('Review and change a pledge amount and beneficiary', () => editPledge(page))
})

async function editPledge(page: Page) {
  const card = await page.request.post('/api/v1/payments/cards', {
    data: { nonce: 'fake-expiring-nonce' },
  })
  expect(card.ok()).toBe(true)
  // Other journeys cancel and change cards on the demo petition under a NOWAIT lock.
  const title = `Install a trail map ${crypto.randomUUID()}`
  const created = await page.request.post('/api/v1/posts', {
    data: {
      type: 'petition',
      title,
      body: 'Post the current map at the park entrance.',
      topicId: '019d1100-0000-7000-8000-000000000008',
      charityIds: ['019d1100-0000-7000-8000-000000000002', '019d1100-0000-7000-8000-000000000003'],
    },
  })
  expect(created.status()).toBe(201)
  const { id } = await created.json()
  await navigateTo(page, `/posts/${id}?lang=es`)
  const reminder = page.getByTestId('review-pledge-card')
  await expect(reminder).toHaveAccessibleName(/Revisar tarjeta/)
  await page.getByTestId('language').click()
  await expect(reminder).toHaveAccessibleName(/Review card/)
  await reminder.click()
  await expect(page).toHaveURL(`/account?petition=${id}`)
  await page.getByTestId('replace-card').click()
  await page.getByTestId('test-card').click()
  await expect(page.getByText(/Your default card is expiring/)).toHaveCount(0)
  await page.getByTestId('return-to-petition').click()
  await expect(page).toHaveURL(`/posts/${id}`)
  await expect(reminder).toHaveCount(0)
  const petition = page.getByRole('article', { name: title })
  await petition.getByRole('radio', { name: /Evergreen Trails/ }).check()
  await petition.getByTestId('pledge-amount').fill('5.00')
  await petition.getByTestId('pledge-confirm').click()
  await expect(petition.getByText(/Your test pledge/)).toContainText('$5.00')
  await page.getByTestId('account').click()
  await page.getByTestId('edit-pledge').click()
  const review = page.getByTestId('review-pledge-edit')
  await expect(review).toBeDisabled()
  await page.getByTestId('pledge-destination').selectOption({ label: 'Repair Together' })
  await page.getByTestId('edit-pledge-amount').fill('0')
  await expect(review).toBeDisabled()
  await page.getByTestId('edit-pledge-amount').fill('9.12')
  await review.click()
  const entry = page.getByRole('article')
  await expect(entry.getByRole('status')).toContainText(
    'Replace $5.00 for Evergreen Trails with $9.12 for Repair Together?',
  )
  await page.getByTestId('revise-pledge').click()
  await page.getByTestId('edit-pledge-amount').fill('9,13')
  await review.click()
  const saved = page.waitForResponse(
    response =>
      response.url().endsWith(`/api/v1/petitions/${id}/edit`) &&
      response.request().method() === 'POST',
  )
  await page.getByTestId('confirm-pledge-edit').click()
  expect((await saved).status()).toBe(200)
  await expect(entry).toContainText('$9.13')
  await expect(page.getByTestId('confirm-pledge-edit')).toHaveCount(0)
  await reloadPage(page)
  await expect(entry).toHaveCount(1)
  await expect(entry).toContainText('$9.13')
  await expect(entry).toContainText('Repair Together')
  await page.getByTestId('pledge-filter').filter({ hasText: 'Canceled or replaced' }).click()
  await expect(page).toHaveURL('/account?history=withdrawn')
  await expect(entry).toHaveCount(1)
  await expect(entry).toContainText('Evergreen Trails')
  await expect(entry).toContainText('$5.00')
  await expect(entry.getByTestId('edit-pledge')).toHaveCount(0)
  await page.getByTestId('current-pledges').click()
  await expect(page).toHaveURL('/account')
  await expect(entry).toContainText('$9.13')
  await page.getByTestId('my-petition').click()
  await expect(page.getByRole('radio', { name: /Repair Together/ })).toBeDisabled()
  await expect(page.getByRole('radio', { name: /Evergreen Trails/ })).toBeEnabled()
}
