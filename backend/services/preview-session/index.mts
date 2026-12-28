import { randomBytes } from 'node:crypto'
import { TimeUnit } from '@valkey/valkey-glide'
import { sessionValkeyClient } from '../../data-stores/valkey/clients.mts'
import { previewSessionKey } from './key.mts'

const sessionSeconds = 24 * 60 * 60
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu

export async function createPreviewSession(ownerId: string, cardId: string): Promise<string> {
  if (!uuid.test(ownerId) || !uuid.test(cardId)) throw new Error('Invalid preview identity')
  const session = randomBytes(32).toString('hex')
  const saved = await sessionValkeyClient.set(previewSessionKey(session), `${ownerId}:${cardId}`, {
    conditionalSet: 'onlyIfDoesNotExist',
    expiry: { type: TimeUnit.Seconds, count: sessionSeconds },
  })
  if (saved !== 'OK') throw new Error('Unable to create preview session')
  return session
}

export async function readPreviewSession(
  session: string | undefined,
): Promise<{ ownerId: string; cardId: string } | null> {
  if (!session || !/^[0-9a-f]{64}$/u.test(session)) return null
  const value = await sessionValkeyClient.get(previewSessionKey(session))
  if (value === null) return null
  const [ownerId, cardId, extra] = value.toString().split(':')
  if (extra !== undefined || !uuid.test(ownerId) || !uuid.test(cardId)) return null
  return { ownerId, cardId }
}
