import type { Application } from '@jongleberry/api-server'
import { requireUser } from '../../auth.mts'
import { json, uuid } from '../../response-helpers.mts'
import { petitionError } from '../../petition-error.mts'
import { sendConfirmation } from '../../../services/accounts/email.mts'
import { changePledgeCard } from '../../../services/petitions/change-card.mts'
import { replaceDecline } from '../../../services/payments/replace-decline.mts'
import { editPledge } from '../../../services/petitions/pledge.mts'

export async function confirm(ownerId: string, id: string, charityId: string) {
  try {
    await sendConfirmation(ownerId, id, charityId)
  } catch {
    console.error('Pledge saved but confirmation email could not be sent')
  }
}

export function registerChanges(app: Application, preview: boolean) {
  app.route('/api/v1/petitions/:id/replace-decline').post(async ctx => {
    const user = await requireUser(ctx)
    const body = await json(ctx)
    const { usdCents } = body
    if (
      Object.keys(body).length !== 5 ||
      body.confirmed !== true ||
      typeof usdCents !== 'number' ||
      !Number.isSafeInteger(usdCents) ||
      usdCents <= 0
    )
      return ctx.throw(422, 'Confirm the exact amount and replacement card')
    const authorization = {
      petitionId: uuid(ctx, ctx.params.id),
      charityId: uuid(ctx, body.charityId),
      declinedId: uuid(ctx, body.declinedId),
      cardId: uuid(ctx, body.cardId),
      usdCents,
    }
    try {
      await replaceDecline(user.id, authorization)
    } catch (err) {
      return petitionError(ctx, err)
    }
    return ctx.json({ ok: true })
  })

  app.route('/api/v1/petitions/:id/change-card').post(async ctx => {
    const user = await requireUser(ctx)
    const petitionId = uuid(ctx, ctx.params.id)
    const body = await json(ctx)
    const { revision, confirmed } = body
    if (
      Object.keys(body).length !== 4 ||
      confirmed !== true ||
      typeof revision !== 'string' ||
      !/^\d{16}$/u.test(revision)
    )
      return ctx.throw(422, 'Confirm a single pledge')
    const charityId = uuid(ctx, body.charityId)
    const cardId = uuid(ctx, body.cardId)
    try {
      await changePledgeCard(user.id, { petitionId, charityId, cardId, revision })
    } catch (err) {
      return petitionError(ctx, err)
    }
    return ctx.json({ ok: true })
  })

  app.route('/api/v1/petitions/:id/edit').post(async ctx => {
    const user = await requireUser(ctx)
    const id = uuid(ctx, ctx.params.id)
    const body = await json(ctx)
    const { revision, confirmed, usdCents } = body
    if (
      Object.keys(body).length !== 5 ||
      confirmed !== true ||
      typeof revision !== 'string' ||
      !/^\d{16}$/u.test(revision) ||
      typeof usdCents !== 'number' ||
      !Number.isSafeInteger(usdCents) ||
      usdCents <= 0
    )
      return ctx.throw(422, 'Confirm a valid change')
    const charityId = uuid(ctx, body.charityId)
    const destinationId = uuid(ctx, body.destinationId)
    try {
      await editPledge(user.id, id, { charityId, destinationId, revision, usdCents })
    } catch (err) {
      return petitionError(ctx, err)
    }
    if (!preview) await confirm(user.id, id, destinationId)
    return ctx.json({ ok: true })
  })
}
