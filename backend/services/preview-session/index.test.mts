import { expect, test } from 'bun:test'
import { sessionValkeyClient } from '../../data-stores/valkey/clients.mts'
import { createPreviewSession, readPreviewSession } from './index.mts'
import { previewSessionKey } from './key.mts'

const ownerId = '019d0000-0000-7000-8000-000000001001'
const cardId = '019d0000-0000-7000-8000-000000001002'

test('the primary returns the newly issued preview session until its Valkey key expires', async () => {
  const token = await createPreviewSession(ownerId, cardId)
  const key = previewSessionKey(token)
  try {
    expect(token).toMatch(/^[0-9a-f]{64}$/u)
    expect(key).not.toContain(token)
    expect(await readPreviewSession(token)).toEqual({ ownerId, cardId })
    const ttl = await sessionValkeyClient.ttl(key)
    expect(ttl).toBeGreaterThan(0)
    expect(ttl).toBeLessThanOrEqual(86400)
    await sessionValkeyClient.expire(key, 0)
    expect(await readPreviewSession(token)).toBeNull()
  } finally {
    await sessionValkeyClient.unlink([key])
  }
})

test('invalid or absent session inputs never establish a preview identity', async () => {
  expect(await readPreviewSession(undefined)).toBeNull()
  expect(await readPreviewSession('malformed')).toBeNull()
  await expect(createPreviewSession('', cardId)).rejects.toThrow()
  const token = await createPreviewSession(ownerId, cardId)
  const key = previewSessionKey(token)
  try {
    await sessionValkeyClient.set(key, 'corrupt', { expiry: 'keepExisting' })
    expect(await readPreviewSession(token)).toBeNull()
  } finally {
    await sessionValkeyClient.unlink([key])
  }
})
