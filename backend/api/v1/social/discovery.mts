import type { Application } from '@jongleberry/api-server'
import { discoverTopics, discoverPosts } from '../../../services/social/discovery.mts'
import { cursor, text, uuid } from '../../response-helpers.mts'

export function registerDiscovery(app: Application) {
  app.route('/api/v1/discovery').get(async ctx => {
    ctx.set('Cache-Control', 'no-store')
    const kind = ctx.query.kind
    const filter = {
      q: ctx.query.q === undefined ? undefined : text(ctx, ctx.query.q, 100),
      cursor: cursor(ctx),
      id: ctx.query.id === undefined ? undefined : uuid(ctx, ctx.query.id),
    }
    if (filter.q?.includes('\0')) return ctx.throw(422, 'Invalid query')
    if (kind === 'topic' || kind === 'charity')
      return ctx.json(await discoverTopics(kind === 'charity', filter))
    if (kind === 'discussion' || kind === 'petition' || (kind === 'post' && filter.id))
      return ctx.json(await discoverPosts(kind, filter))
    return ctx.throw(422, 'Invalid category')
  })
}
