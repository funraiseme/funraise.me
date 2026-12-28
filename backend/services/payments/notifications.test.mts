import { test, expect } from 'bun:test'
import { paymentMessage } from './notifications.mts'

test('result notices localize exact amounts and identify simulated payments', () => {
  const row = {
    address: 'example@example.test',
    charge_id: 'reference',
    attempts: 1,
    charity: 'Water\r\nProject',
    created_at: new Date('2026-12-27T00:00:00Z'),
    usd_minor_units: '9007199254740993',
  }
  const receipt = paymentMessage({ ...row, state: 'settled', locale: 'en' })
  expect(receipt.subject).toBe('Sandbox payment receipt')
  expect(receipt.text).toContain(
    'Funraise received your sandbox payment of 90,071,992,547,409.93 USD for a grant to Water Project',
  )
  expect(receipt.text).toContain('December 27, 2026')
  expect(receipt.text).toContain('not a tax receipt')
  const declined = paymentMessage({ ...row, state: 'declined', locale: 'en', usd_minor_units: '3' })
  expect(declined.subject).toBe('Sandbox payment declined')
  expect(declined.text).toContain(
    '0.03 USD to Funraise for a grant to Water Project did not go through',
  )
  const settledSpanish = paymentMessage({ ...row, state: 'settled', locale: 'es' })
  expect(settledSpanish.text).toContain('Funraise recibió el pago de prueba')
  expect(settledSpanish.text).toContain('La subvención se registra por separado.')
  const declinedSpanish = paymentMessage({
    ...row,
    state: 'declined',
    locale: 'es',
    usd_minor_units: '3',
  })
  expect(declinedSpanish.text).toContain('No se completó el pago de prueba de 0,03 USD')
  expect(declinedSpanish.text).toContain('no es un recibo fiscal')
})
