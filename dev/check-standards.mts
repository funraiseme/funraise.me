import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'

function ruleIds(repository: string) {
  const ids = new Set<string>()
  const cwd = join(repository, '.no-mistakes/rules')
  for (const path of new Bun.Glob('**/*.{yml,yaml}').scanSync({ cwd, absolute: true })) {
    const rules: unknown = parse(readFileSync(path, 'utf8'))
    assert(Array.isArray(rules), `Expected a list of rules in ${path}`)
    for (const entry of rules) {
      const id: unknown = entry?.rule
      assert(typeof id === 'string' && id.length, `Missing rule ID in ${path}`)
      ids.add(id)
    }
  }
  assert(ids.size, `No policy declarations in ${cwd}`)
  return ids
}

function compare(expected: Set<string>, actual: Set<string>, source: string) {
  const missing = [...expected].filter(id => !actual.has(id))
  assert(!missing.length, `${source} missing rules: ${missing.join(', ')}`)
}

const reference: {
  revision: string
  referenceRules: string[]
  differences: { reason: string; rules: string[] }[]
} = parse(await Bun.file('static-code-analysis/vouchington.yml').text())
assert(/^[0-9a-f]{40}$/u.test(reference.revision))
const expected = new Set(reference.referenceRules)
assert(
  expected.size && expected.size === reference.referenceRules.length,
  'Empty or duplicate rule IDs',
)
const checkout = process.argv[2]
if (checkout) {
  const upstream = ruleIds(checkout)
  compare(upstream, expected, 'Reference inventory')
  compare(expected, upstream, 'Supplied checkout')
}
const local = ruleIds('.')
for (const { reason, rules } of reference.differences) {
  assert(reason.trim() && rules.length, 'Document each difference')
  for (const id of rules) {
    assert(expected.delete(id), `Unknown or repeated difference: ${id}`)
    assert(!local.has(id), `Remove obsolete difference: ${id}`)
  }
}
compare(expected, local, 'Local policy')
console.info(
  `Verified ${expected.size} shared rule IDs against ${reference.revision}, ${reference.referenceRules.length - expected.size} documented differences.`,
)
