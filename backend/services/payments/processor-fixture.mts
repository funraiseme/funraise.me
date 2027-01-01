import { Readable } from 'node:stream'
import braintree from 'braintree'
export function processor() {
  const mock = new braintree.BraintreeGateway({
    environment: braintree.Environment.Sandbox,
    merchantId: 'example',
    publicKey: 'example',
    privateKey: 'example',
  })
  if (!('http' in mock)) throw new Error('Expected SDK transport')
  return mock
}

export type Query = { search: { settledAt: { min: Date; max: Date }; ids?: string[] } }
export type Reply = (error: Error | null, data?: unknown) => void

export function searchResults(
  entries: { id: string; [field: string]: unknown }[],
  ids = entries.map(row => row.id),
  count = ids.length,
) {
  return Object.assign(Readable.from(entries), {
    searchResponse: { ids, length: () => count },
  })
}

export function reportResults(...args: Parameters<typeof searchResults>) {
  const stream = searchResults(...args)
  queueMicrotask(() => stream.emit('ready'))
  return stream
}
