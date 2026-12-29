import { navigateTo, reloadPage } from './helpers/hydration'
import { test } from './helpers/test'
import { expect, type APIRequestContext } from '@playwright/test'

async function authenticate(request: APIRequestContext, email: string) {
  const issued = await request.post('/api/v1/auth/challenges', { data: { email, name: 'Alex' } })
  expect(issued.status()).toBe(200)
  const challenge = await issued.json()
  const session = await request.post('/api/v1/auth/sessions', {
    data: { challengeId: challenge.challengeId, code: challenge.previewCode },
  })
  expect(session.ok()).toBe(true)
}

test('a member can challenge completion and see why staff reopened the petition', async ({
  page,
  staffPage: staff,
}) => {
  await authenticate(page.request, `${crypto.randomUUID()}@example.test`)
  const title = `Open the east entrance ${crypto.randomUUID()}`
  const published = await page.request.post('/api/v1/posts', {
    data: {
      type: 'petition',
      title,
      body: 'Open a second accessible entrance.',
      topicId: '019d1100-0000-7000-8000-000000000008',
      charityIds: ['019d1100-0000-7000-8000-000000000002'],
    },
  })
  expect(published.status()).toBe(201)
  const { id } = await published.json()
  await navigateTo(page, `/posts/${id}`)
  const form = page.getByTestId('fulfillment-form')
  await form.getByTestId('fulfillment-body').fill('The entrance appears on the new site map.')
  await form.getByTestId('fulfillment-submit').click()
  await expect(page.getByTestId('my-submission')).toContainText('Evidence · Under review')
  await authenticate(staff.request, 'admin@example.test')
  await navigateTo(staff, '/admin?tab=fulfillment')
  const item = staff.getByTestId('staff-submission').filter({ hasText: title })
  await expect(item.getByTestId('review-petition')).toHaveAttribute('href', `/posts/${id}`)
  await item.getByTestId('fulfillment-decision').selectOption('accept')
  await item.getByTestId('fulfillment-body').fill('We confirmed the map was published.')
  await item.getByTestId('fulfillment-submit').click()
  await expect(item).toHaveCount(0)
  await staff.getByTestId('admin-tab').filter({ hasText: 'Petitions' }).click()
  const petition = staff.getByTestId('staff-petition').filter({ hasText: title })
  await petition.getByTestId('evidence').fill('The published map shows the new entrance.')
  await petition.getByTestId('apply-change').click()
  await expect(petition.getByTestId('confirm-collection')).toBeVisible()
  await reloadPage(page)
  await form.getByTestId('fulfillment-kind').selectOption('challenge')
  await form.getByTestId('fulfillment-body').fill('Construction barriers are still in place.')
  await form.getByTestId('fulfillment-submit').click()
  const challenge = page.getByTestId('my-submission').filter({ hasText: 'Challenge' })
  await expect(challenge).toContainText('Under review')
  await reloadPage(staff)
  await expect(petition).toContainText('Collection paused for review')
  await expect(petition.getByTestId('confirm-collection')).toHaveCount(0)
  await staff.getByTestId('admin-tab').filter({ hasText: 'Verification' }).click()
  await item.getByTestId('fulfillment-decision').selectOption('accept')
  const reason = 'The contractor confirmed the entrance is still closed.'
  await item.getByTestId('fulfillment-body').fill(reason)
  await item.getByTestId('fulfillment-submit').click()
  await expect(item).toHaveCount(0)
  await reloadPage(page)
  await expect(challenge).toContainText(reason)
  await expect(page.getByTestId('fulfillment')).toContainText('Challenge · Accepted')
  await expect(page.getByTestId('more-submissions')).toHaveCount(0)
})

test('terms explain immediate collection and challenges in both languages', async ({ page }) => {
  await navigateTo(page, '/terms')
  await expect(page.getByText(/no guaranteed waiting period/)).toBeVisible()
  await page.getByTestId('language').click()
  await expect(page.getByText(/No hay un plazo de espera garantizado/)).toBeVisible()
})
