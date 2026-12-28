import type { Application } from '@jongleberry/api-server'
import { previewAccounting } from '../../../services/petitions/accounting.mts'
import { pledgeCard, PledgeUnavailableError } from '../../../services/petitions/pledge.mts'
import { createPreviewSession, readPreviewSession } from '../../../services/preview-session/index.mts'
import { createPreviewSupporter, previewPetitionId } from '../../../services/preview/fixtures.mts'

export function registerPreviewRoutes(app: Application) {
  app.route('/api/v1/preview-sessions').post(async ctx => {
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
    const id = previewPetitionId(ctx.params.id)
    if (!id) return ctx.throw(404, 'Petition not found')
    const actor = await readPreviewSession(ctx.cookies.get('preview-session'))
    const petition = await previewAccounting(id, actor?.ownerId ?? null)
    if (!petition) return ctx.throw(404, 'Petition not found')
    return ctx.json({ petition: { ...petition, id } })
  })

  app.route('/api/v1/petitions/:id/pledges').post(async ctx => {
    ctx.set('Cache-Control', 'private, no-store')
    const id = previewPetitionId(ctx.params.id)
    if (!id) return ctx.throw(404, 'Petition not found')
    if (!ctx.request.is('application/json')) return ctx.throw(415, 'JSON required')
    const body = await ctx.request.json<{ charityId?: unknown; usdCents?: unknown }>()
    const { charityId, usdCents } = body ?? {}
    if (typeof charityId !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(charityId)
      || typeof usdCents !== 'number' || !Number.isSafeInteger(usdCents) || usdCents <= 0) {
      return ctx.throw(422, 'Invalid pledge')
    }
    const actor = await readPreviewSession(ctx.cookies.get('preview-session'))
    if (!actor) return ctx.throw(401, 'Unauthorized')
    try {
      await pledgeCard(actor.ownerId, actor.cardId, id, charityId, usdCents)
    } catch (error) {
      if (error instanceof PledgeUnavailableError) return ctx.throw(422, 'Pledge unavailable')
      if (error instanceof Error && 'code' in error && error.code === '55P03') {
        return ctx.throw(409, 'Petition busy')
      }
      throw error
    }
    ctx.setStatus(201)
    return ctx.json({ pledge: { charityId, usdCents } })
  })
}
