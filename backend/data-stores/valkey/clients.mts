import { getValkeyClientByUrl } from 'valkyries'

const sessionUrl = process.env.VALKEY_SESSION_URL || process.env.VALKEY_URL
if (!sessionUrl) throw new Error('Set VALKEY_SESSION_URL or VALKEY_URL for preview sessions')

export const sessionValkeyClient = getValkeyClientByUrl(sessionUrl, {
  name: 'preview-sessions',
  readFrom: 'primary',
})
