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
