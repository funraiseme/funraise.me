import { expect, type Page } from '@playwright/test'

export async function publishPledges(donor: Page) {
  const title = `Keep parks open ${crypto.randomUUID()}`
  const charityIds = [
    '019d1100-0000-7000-8000-000000000002',
    '019d1100-0000-7000-8000-000000000003',
  ]
  const publish = await donor.request.post('/api/v1/posts', {
    data: {
      title,
      type: 'petition',
      body: 'Publish the extended park hours.',
      topicId: '019d1100-0000-7000-8000-000000000008',
      charityIds,
    },
  })
  expect(publish.status()).toBe(201)
  const { id } = await publish.json()
  async function pledgeTo(index: number) {
    const charityId = charityIds[index]
    const pledge = await donor.request.post(`/api/v1/petitions/${id}/pledges`, {
      data: { charityId, usdCents: 1000 + index },
    })
    expect(pledge.status()).toBe(201)
  }
  await pledgeTo(0)
  await pledgeTo(1)
  return { id, title, charityIds }
}
