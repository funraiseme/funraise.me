import assert from 'node:assert/strict'
import { stringify } from 'yaml'
import { declarations } from './check-standards.mts'
import { fingerprint } from './reviewed-settings.mts'

const [, , id, checkout] = process.argv
assert(id && checkout, 'Usage: bun dev/inspect-standard.mts RULE REFERENCE_CHECKOUT')
for (const repository of ['.', checkout]) {
  const settings = declarations(repository).get(id)
  assert(settings, `No declaration of ${id} in ${repository}`)
  console.info(stringify({ repository, rule: id, fingerprint: fingerprint(settings), settings }))
}
