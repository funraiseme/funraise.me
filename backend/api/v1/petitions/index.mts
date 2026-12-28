import { optionalUser, optionalViewerId, requireUser } from '../../auth.mts'
import { json, uuid } from '../../response-helpers.mts'
import { PetitionNotFound } from '../../../services/petitions/lock.mts'
import { sendConfirmation } from '../../../services/accounts/email.mts'
import type { Application, Context } from '@jongleberry/api-server'
import { previewAccounting } from '../../../services/petitions/accounting.mts'
import { pledgeCard, PledgeUnavailableError, revokePledge } from '../../../services/petitions/pledge.mts'
import { createPreviewSession, readPreviewSession } from '../../../services/preview-session/index.mts'
import { createPreviewSupporter, previewPetitionId } from '../../../services/preview/fixtures.mts'

function resolvePetition(id: string | undefined, preview: boolean) {
  if (id && /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(id)) return id
  return preview ? previewPetitionId(id) : null
}

function pledgeError(ctx: Context, error: unknown, status: 409 | 422) {
  if (error instanceof PetitionNotFound) return ctx.throw(404, 'Petition not found')
  if (error instanceof PledgeUnavailableError) return ctx.throw(status, 'Pledge unavailable')
  if (error instanceof Error && 'code' in error && error.code === '55P03') {
    return ctx.throw(409, 'Petition busy')
  }
  throw error
}

export function registerPetitionRoutes(app: Application, preview: boolean) {
  if (preview) app.route('/api/v1/preview-sessions').post(async ctx => {
    ctx.set('Cache-Control', 'private, no-store')
    if (!ctx.request.is('application/json')) return ctx.throw(415, 'JSON required')
    const session = await readPreviewSession(ctx.cookies.get('preview-session'))
    if (!session) {
      const actor = await createPreviewSupporter()
      const token = await createPreviewSession(actor.ownerId, actor.cardId)
      ctx.cookies.set('preview-session', token, { httpOnly: true, sameSite: 'lax', path: '/' })
      ctx.setStatus(201)
    }
    return ctx.json({ ready: true })
  })

  app.route('/api/v1/petitions/:id').get(async ctx => {
    ctx.set('Cache-Control', 'private, no-store')
    const id = resolvePetition(ctx.params.id, preview)
    if (!id) return ctx.throw(404, 'Petition not found')
    const petition = await previewAccounting(id, await optionalViewerId(ctx))
    if (!petition) return ctx.throw(404, 'Petition not found')
    return ctx.json({ petition: { ...petition, id } })
  })

  app.route('/api/v1/petitions/:id/revoke').post(async ctx => {
    const user = await requireUser(ctx)
    const id = resolvePetition(ctx.params.id, preview)
    if (!id) return ctx.throw(404, 'Petition not found')
    const charityId = uuid(ctx, (await json(ctx)).charityId)
    try {
      await revokePledge(user.id, id, charityId)
    } catch (error) {
      return pledgeError(ctx, error, 409)
    }
    return ctx.json({ ok: true })
  })

  app.route('/api/v1/petitions/:id/pledges').post(async ctx => {
    ctx.set('Cache-Control', 'private, no-store')
    const id = resolvePetition(ctx.params.id, preview)
    if (!id) return ctx.throw(404, 'Petition not found')
    if (!ctx.request.is('application/json')) return ctx.throw(415, 'JSON required')
    const body = await ctx.request.json<{ charityId?: unknown; usdCents?: unknown }>()
    const { charityId, usdCents } = body ?? {}
    if (typeof charityId !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(charityId)
      || typeof usdCents !== 'number' || !Number.isSafeInteger(usdCents) || usdCents <= 0) {
      return ctx.throw(422, 'Invalid pledge')
    }
    const user = await optionalUser(ctx)
    const guest = !user && preview ? await readPreviewSession(ctx.cookies.get('preview-session')) : null
    const ownerId = user?.id ?? guest?.ownerId
    const cardId = user?.cardId ?? guest?.cardId
    if (!ownerId) return ctx.throw(401, 'Unauthorized')
    if (!cardId) return ctx.throw(422, 'Add a card before pledging')
    try {
      await pledgeCard(ownerId, cardId, id, charityId, usdCents)
    } catch (error) {
      return pledgeError(ctx, error, 422)
    }
    if (!preview) {
      try {
        await sendConfirmation(ownerId, id, charityId)
      } catch {
        console.error('Pledge saved but confirmation email could not be sent')
      }
    }
    ctx.setStatus(201)
    return ctx.json({ pledge: { charityId, usdCents } })
  })
}
