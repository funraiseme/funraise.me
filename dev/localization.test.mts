import { ApiError } from '@vouchington/api-client'
import { publishFailure } from '../web/app/create/post-input.ts'
import { pledgeFailure } from '../web/components/pledge-notice.ts'
import { test, expect } from 'bun:test'
import { labels } from '../web/app/accounting/labels.ts'
import { grantLabels } from '../web/app/admin/grant-labels.ts'
import { copy } from '../web/app/copy.ts'
import { words, href } from '../web/app/words.ts'
import { formatUSD, parseCents } from '../web/app/money.ts'

function differences(en: Record<string, string>, es: Record<string, string>) {
  return [...new Set([...Object.keys(en), ...Object.keys(es)])].filter(
    key => !en[key]?.trim() || !es[key]?.trim() || en[key].trim() === es[key].trim(),
  )
}

test('English and Spanish interface catalogs are complete and translated', () => {
  expect(
    differences({ a: 'Start', b: 'Stop', c: 'Cancel' }, { b: 'Stop', c: ' ', d: 'Buscar' }),
  ).toEqual(['a', 'b', 'c', 'd'])
  expect(differences(words.en, words.es)).toEqual([])
  expect(differences(copy.en, copy.es)).toEqual([])
  expect(differences(labels.en, labels.es)).toEqual([])
  expect(differences(grantLabels.en, grantLabels.es)).toEqual([])
})

test('Spanish amounts retain cents and links preserve the selected report', () => {
  expect(parseCents('0,01')).toBe(1)
  expect(parseCents('1.000,00')).toBeNull()
  expect(formatUSD('es')('-1')).toContain('-0,01')
  expect(formatUSD('en')('123456')).toBe('$1,234.56')
  expect(href('/accounting', 'es', { month: '2026-01' })).toBe('/accounting?lang=es&month=2026-01')
})

test('a lost response leaves publication and pledge outcomes unconfirmed', () => {
  const offline = new TypeError('Failed to fetch')
  for (const error of [offline, new ApiError('Network failure', 500, offline)]) {
    expect(publishFailure(error)).toBe('unconfirmed')
    expect(pledgeFailure(error)).toBe('unknown')
  }
  const expired = new ApiError('Sign in', 401)
  expect(publishFailure(expired)).toBe('session')
  expect(pledgeFailure(expired)).toBe('session')
  expect(pledgeFailure(new ApiError('Changed', 409))).toBe('failed')
  expect(publishFailure(new ApiError('Too many posts', 429))).toBe('limited')
})
