import type { Application } from '@jongleberry/api-server'
import { requireUser } from '../../auth.mts'
import { uuid } from '../../response-helpers.mts'
import { readCover, saveCover } from '../../../services/media/index.mts'
import { imageStorage, maxImageBytes } from '../../../services/media/storage.mts'

export function registerMediaRoutes(app: Application, preview: boolean) {
  const storage = preview ? null : imageStorage(process.env.FUNRAISE_IMAGE_BUCKET)
  app
    .route('/api/v1/posts/:id/image')
    .get(async ctx => {
      ctx.set('Cache-Control', 'private, no-store')
      ctx.set('X-Content-Type-Options', 'nosniff')
      const image = await readCover(storage, uuid(ctx, ctx.params.id))
      if (!image) return ctx.throw(404, 'Image not found')
      return ctx.response.buffer(image, 'image/webp')
    })
    .post(
      async ctx => {
        const user = await requireUser(ctx)
        const postId = uuid(ctx, ctx.params.id)
        const type = ctx.req.headers['content-type']?.split(';')[0].trim().toLowerCase() ?? ''
        const input = await ctx.request.buffer(maxImageBytes)
        const result = await saveCover(storage, user.id, postId, input, type)
        if (result === 'forbidden') return ctx.throw(403, 'Forbidden')
        if (result === 'invalid') return ctx.throw(422, 'Invalid image')
        if (result === 'conflict') return ctx.throw(409, 'Image changed')
        ctx.setStatus(201)
        return ctx.json({ saved: true })
      },
      { acceptedMediaTypes: ['image/jpeg', 'image/png', 'image/webp'] },
    )
}
