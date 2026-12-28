import { createServer } from 'node:http'
import { createApp } from '@jongleberry/api-server'
import { publicAccounting, petitionAccounting } from '../backend/accounting.mts'
import { openStore } from '../backend/store.mts'

const app = createApp({ trustProxy: false, bodyLimit: 64 * 1024 })
const db = openStore(process.env.DATABASE_PATH ?? ':memory:')
app.route('/health').get(ctx => ctx.json({ ok: true }))
app.route('/accounting').get(ctx => ctx.json(publicAccounting(db)))
app.route('/accounting/:id').get(ctx => {
  if (!ctx.params.id) return ctx.throw(404, 'Petition not found')
  const totals = petitionAccounting(db, ctx.params.id)
  if (!totals) ctx.throw(404, 'Petition not found')
  return ctx.json(totals)
})
const port = Number(process.env.PORT ?? 3200)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT')
createServer(app.callback()).listen(port)
