'use client'

import { clientApi } from './instance'

export type Challenge = { challengeId: string; previewCode?: string }

export function requestCode(email: string, name: string, locale: string) {
  return clientApi.post<Challenge>('/api/v1/auth/challenges', { email, name, locale })
}
export function signIn(challengeId: string, code: string) {
  return clientApi.post('/api/v1/auth/sessions', { challengeId, code })
}
export function signOut() {
  return clientApi.post('/api/v1/auth/logout', {})
}
export function saveCard(nonce: string) {
  return clientApi.post('/api/v1/payments/cards', { nonce })
}
export async function openCardFields() {
  const [token, sdk, fields] = await Promise.all([
    clientApi.post<{ clientToken: string }>('/api/v1/payments/client-token', {}),
    import('braintree-web/client'),
    import('braintree-web/hosted-fields'),
  ])
  const client = await sdk.create({ authorization: token.clientToken })
  return fields.create({
    client,
    fields: {
      number: { container: '#number' },
      expirationDate: { container: '#expiration', placeholder: 'MM / YY' },
      cvv: { container: '#cvv' },
    },
  })
}
