import { createServer } from 'node:http'
import { createApp } from '@jongleberry/api-server'
import { closeValkeyClients } from 'valkyries'
import { registerPreviewRoutes } from '../../api/v1/petitions/index.mts'
import { psql } from '../../data-stores/psql/index.mts'
import { registerAccountingRoutes } from '../../api/v1/accounting/index.mts'
import { seedPreview } from '../../services/preview/fixtures.mts'

const app = createApp({ trustProxy: false, bodyLimit: 64 * 1024 })
const preview = process.env.FUNRAISE_PREVIEW === '1'
if (preview) {
  await seedPreview()
  registerPreviewRoutes(app)
}
app.route('/health').get(ctx => ctx.json({ ok: true }))
registerAccountingRoutes(app)
const port = Number(process.env.PORT ?? 3200)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT')
const server = createServer(app.callback()).listen(port, preview ? '127.0.0.1' : '0.0.0.0')
function shutdown() {
  server.close(async () => {
    await Promise.all([psql.close(), closeValkeyClients({ throwOnError: true })])
  })
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
