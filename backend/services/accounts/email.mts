import { SESClient } from '@aws-sdk/client-ses'
import { SES_CLIENT_CONFIG, buildSendEmailCommand } from '@vouchington/aws/ses'
import sql from 'sql-template-strings'
import { read } from '../../data-stores/psql/index.mts'
import { pledgeConfirmation } from '../petitions/confirmation.mts'

export function signInMessage(code: string, locale: 'en' | 'es') {
  return locale === 'es'
    ? {
        subject: 'Tu código de acceso a funraise.me',
        text: `Tu código de acceso es ${code}. Caduca en 10 minutos. Si no lo solicitaste, ignora este correo.`,
      }
    : {
        subject: 'Your funraise.me sign-in code',
        text: `Your sign-in code is ${code}. It expires in 10 minutes. If you didn’t request this, ignore this email.`,
      }
}

export async function sendMessage(to: string, message: { subject: string; text: string }) {
  const source = process.env.EMAIL_FROM
  if (!source) throw new Error('EMAIL_FROM is required for SES delivery')
  const configuration = process.env.SES_CONFIGURATION_SET
  if (!configuration) throw new Error('SES_CONFIGURATION_SET is required for SES delivery')
  const command = buildSendEmailCommand({ source, to, ...message })
  command.input.ConfigurationSetName = configuration
  const client = new SESClient(SES_CLIENT_CONFIG)
  try {
    await client.send(command)
  } finally {
    client.destroy()
  }
}

export async function sendConfirmation(ownerId: string, petitionId: string, charityId: string) {
  const { rows } = await read<{
    address: string
    locale: 'en' | 'es'
  }>(sql`/* confirmationRecipient */
    SELECT address, locale FROM user_emails WHERE user_id = ${ownerId}
  `)
  const recipient = rows[0]
  if (!recipient) throw new Error('Missing verified address')
  const message = await pledgeConfirmation(ownerId, petitionId, charityId, recipient.locale)
  await sendMessage(recipient.address, message)
}
