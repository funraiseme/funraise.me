import type { Context } from '@jongleberry/api-server'
import { applyRateLimitResult } from '@vouchington/rate-limit'
import { requireUser } from './auth.mts'
import { limitStatement } from './guard.mts'

export async function requireStaff(ctx: Context, adminOnly = false) {
  const user = await requireUser(ctx)
  if (user.role === 'member' || (adminOnly && user.role !== 'admin'))
    return ctx.throw(403, 'Forbidden')
  return user
}

export async function requireStatementAdmin(ctx: Context) {
  const user = await requireStaff(ctx, true)
  applyRateLimitResult(ctx, await limitStatement(user.id))
}

export async function json(ctx: Context, limit?: number): Promise<Record<string, unknown>> {
  if (!ctx.request.is('application/json')) return ctx.throw(415, 'JSON required')
  const body = await ctx.request.json<Record<string, unknown>>(limit)
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return ctx.throw(422, 'Invalid input')
  return body
}

export function text(ctx: Context, value: unknown, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max)
    return ctx.throw(422, 'Invalid text')
  return value.trim()
}

export function uuid(ctx: Context, value: unknown) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(value)) {
    return ctx.throw(422, 'Invalid identifier')
  }
  return value.toLowerCase()
}

export function cursor(ctx: Context) {
  return ctx.query.cursor === undefined ? undefined : uuid(ctx, ctx.query.cursor)
}
