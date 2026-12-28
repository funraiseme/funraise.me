import { registerMediaRoutes } from '../../api/v1/media/index.mts'
import { guard } from '../../api/guard.mts'
import { registerAccounts } from '../../api/v1/accounts/index.mts'
import { registerSocialRoutes } from '../../api/v1/social/index.mts'
import { registerPaymentRoutes } from '../../api/v1/payments/index.mts'
import { registerAdminRoutes } from '../../api/v1/admin/index.mts'
import { createServer } from 'node:http'
import { createApp } from '@jongleberry/api-server'
import { closeValkeyClients } from 'valkyries'
import { registerPetitionRoutes } from '../../api/v1/petitions/index.mts'
import { psql } from '../../data-stores/psql/index.mts'
import { registerAccountingRoutes } from '../../api/v1/accounting/index.mts'
import { seedPreview } from '../../services/preview/fixtures.mts'

const app = createApp({ trustProxy: false, bodyLimit: 64 * 1024 })
const preview = process.env.FUNRAISE_PREVIEW === '1'
if (preview) {
  await seedPreview()
}
registerMediaRoutes(app, preview)
registerAccounts(app, preview)
registerPetitionRoutes(app, preview)
registerSocialRoutes(app)
registerPaymentRoutes(app)
registerAdminRoutes(app)
app.route('/health').get(ctx => ctx.json({ ok: true }))
registerAccountingRoutes(app)
const port = Number(process.env.PORT ?? 3200)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT')
const server = createServer(guard(app.callback(), preview)).listen(
  port,
  preview ? '127.0.0.1' : '0.0.0.0',
)
function shutdown() {
  server.close(async () => {
    await Promise.all([psql.close(), closeValkeyClients({ throwOnError: true })])
  })
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
