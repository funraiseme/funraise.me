import { readPreviewSession } from '../services/preview-session/index.mts'
import type { Context } from '@jongleberry/api-server'
import { accountFromSession, type Account } from '../services/accounts/index.mts'

export async function optionalUser(ctx: Context) {
  ctx.set('Cache-Control', 'private, no-store')
  return accountFromSession(ctx.cookies.get('funraise-session'))
}

export async function requireUser(ctx: Context): Promise<Account> {
  const user = await optionalUser(ctx)
  if (!user) return ctx.throw(401, 'Unauthorized')
  return user
}

export async function optionalViewerId(ctx: Context): Promise<string | null> {
  const user = await optionalUser(ctx)
  if (user) return user.id
  if (process.env.FUNRAISE_PREVIEW !== '1') return null
  return (await readPreviewSession(ctx.cookies.get('preview-session')))?.ownerId ?? null
}
