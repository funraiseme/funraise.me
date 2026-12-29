import { once } from 'node:events'
import { createServer } from 'node:http'
import { createApp } from '@jongleberry/api-server'
import { guard } from '../../guard.mts'
import { registerAccounts } from './index.mts'
if (!new URL(process.env.DATABASE_URL ?? '').pathname.startsWith('/voucha-tmp-')) {
  throw new Error('Account integration tests require a temporary database')
}

export async function serve(preview: boolean, guarded: boolean) {
  const app = createApp()
  registerAccounts(app, preview)
  app.route('/health').get(ctx => ctx.json({ ok: true }))
  const server = createServer(guarded ? guard(app.callback(), preview) : app.callback())
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No account listener')
  const origin = `http://127.0.0.1:${address.port}`
  return {
    origin,
    post(path: string, body: object, headers: Record<string, string> = {}) {
      return fetch(`${origin}/api/v1/auth/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      })
    },
    [Symbol.asyncDispose]: () => server[Symbol.asyncDispose](),
  }
}
