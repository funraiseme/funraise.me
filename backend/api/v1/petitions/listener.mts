import { registerAccountingRoutes } from '../accounting/index.mts'
import { createApp } from '@jongleberry/api-server'
import { expect } from 'bun:test'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { registerAdminRoutes } from '../admin/index.mts'
import { registerPetitionRoutes } from './index.mts'

export async function serve(preview: boolean) {
  const app = createApp()
  registerPetitionRoutes(app, preview)
  registerAdminRoutes(app)
  registerAccountingRoutes(app)
  const server = createServer(app.callback()).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No petition listener')
  const origin = `http://127.0.0.1:${address.port}/api/v1`
  return {
    async request(route: string, status: number, cookie = '', data?: object) {
      const response = await fetch(origin + route, {
        method: data ? 'POST' : 'GET',
        headers: { cookie, 'content-type': 'application/json' },
        body: data && JSON.stringify(data),
      })
      expect(response.status, route).toBe(status)
      return response
    },
    [Symbol.asyncDispose]: () => server[Symbol.asyncDispose](),
  }
}
