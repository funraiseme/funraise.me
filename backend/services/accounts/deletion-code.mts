import { createHash, randomBytes, randomInt } from 'node:crypto'
import { TimeUnit } from '@valkey/valkey-glide'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { sessionValkeyClient } from '../../data-stores/valkey/clients.mts'

export async function deletionRecipient(userId: string) {
  const { rows } = await write<{ address: string; locale: string }>(sql`/* deletionRecipient */
    SELECT address,locale FROM user_emails WHERE user_id=${userId}
  `)
  return rows[0]
}

export function deletionMessage(code: string, locale: string) {
  return locale === 'es'
    ? {
        subject: 'Confirma la eliminación de tu cuenta de funraise.me',
        text: `Tu código para eliminar la cuenta es ${code}. Caduca en 10 minutos. Si no lo solicitaste, no lo compartas.`,
      }
    : {
        subject: 'Confirm deletion of your funraise.me account',
        text: `Your account deletion code is ${code}. It expires in 10 minutes. If you did not request deletion, do not share this code.`,
      }
}

function hash(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

// Separate namespace and single attempt. Another session cannot redeem this code.
function deletionKey(user: string, session: string) {
  return `funraise:close:${hash(`${user}:${session}`)}`
}

export async function startDeletion(user: string, session: string) {
  const challengeId = randomBytes(24).toString('hex')
  const code = randomInt(10000000, 100000000).toString()
  await sessionValkeyClient.set(deletionKey(user, session), hash(`${challengeId}:${code}`), {
    expiry: { type: TimeUnit.Seconds, count: 600 },
  })
  return { challengeId, code }
}

export async function consumeDeletion(user: string, session: string, id: string, code: string) {
  const value = await sessionValkeyClient.getdel(deletionKey(user, session))
  return value?.toString() === hash(`${id}:${code}`)
}
