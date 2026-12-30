import { expect, test } from 'bun:test'
import { parseChallenge } from './challenge.mts'

test('sign-in requires a versioned challenge with valid fields', () => {
  const previous = { email: 'person@example.test', name: 'Member', locale: 'en' }
  expect(parseChallenge(JSON.stringify(previous))).toBeNull()
  const valid = { ...previous, version: 0 }
  expect(parseChallenge(JSON.stringify(valid))).toEqual(valid)
  for (const change of [
    { version: 0.5 },
    { version: '0' },
    { name: 0 },
    { email: null },
    { locale: 'unknown' },
  ]) {
    expect(parseChallenge(JSON.stringify({ ...valid, ...change }))).toBeNull()
  }
})
