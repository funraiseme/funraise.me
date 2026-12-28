import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fingerprint } from './reviewed-settings.mts'
import { checkStandards } from './check-standards.mts'

const accepted = `
- rule: browser
  projects: [web]
  severity: error
- rule: budget
  scope: repository
  options: { max: 30, localPath: src }
- rule: boundary
  include: ['backend/**/*.mts']
- rule: boundary
  include: ['web/**/*.tsx']
`

function policy(dir: string, contents: string) {
  const rules = join(dir, '.no-mistakes/rules/nested')
  mkdirSync(rules, { recursive: true })
  writeFileSync(join(rules, 'sample.yml'), contents)
}

const boundary = fingerprint([{ include: ['backend/**/*.mts'] }, { include: ['web/**/*.tsx'] }])
function budget(localPath: string) {
  return fingerprint([{ scope: 'repository', options: { max: 30, localPath } }])
}

function check(local: string, upstream?: string) {
  const root = mkdtempSync(join(tmpdir(), 'policy-test-'))
  try {
    const inventory = join(root, 'static-code-analysis')
    mkdirSync(inventory)
    writeFileSync(
      join(inventory, 'vouchington.yml'),
      `
revision: '${'a'.repeat(40)}'
exact: { browser: { projects: [web] } }
sharedOptions: { budget: { max: 30 } }
otherRules: [boundary]
localScopes:
  boundary:
    - include: ['backend/**/*.mts']
    - include: ['web/**/*.tsx']
advisory: []
upstreamAdvisory: []
differences: []
reviews:
  - reason: Runtime source locations differ.
    rules:
      boundary: [${boundary}, ${boundary}]
      budget: [${budget('src')}, ${budget('lib')}]
`,
    )
    policy(root, local)
    if (!upstream) return checkStandards(root)
    const checkout = join(root, 'reference')
    policy(checkout, upstream)
    return checkStandards(root, checkout)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('project-specific options may differ while the shared limit agrees', () => {
  expect(check(accepted, accepted.replace('src', 'lib'))).toContain('3 shared rule IDs')
})

test.each([
  ['web', 'other', 'pinned policy for browser'],
  ['max: 30', 'max: 31', 'budget.max'],
  ['error', 'advisory', 'Review advisory rules'],
  ['backend/**', 'backend/api/**', 'file scopes for boundary'],
  ["- rule: boundary\n  include: ['backend/**/*.mts']", '', 'declaration count'],
])('detects a policy change to %s', (before, after, message) => {
  expect(() => check(accepted.replace(before, after))).toThrow(message)
})

test('checks upstream options even when the list of IDs is unchanged', () => {
  expect(() => check(accepted, accepted.replace('max: 30', 'max: 24'))).toThrow('budget.max')
})

test('an adapted option cannot drift independently of the shared limit', () => {
  expect(() => check(accepted.replace('src', 'elsewhere'))).toThrow('budget local')
  expect(() => check(accepted, accepted.replace('src', 'elsewhere'))).toThrow('budget upstream')
})

test('key order is cosmetic but nested values and rule order affect the review', () => {
  const first = { scope: 'repository', options: { max: 30 } }
  const second = { scope: 'repository', options: { max: 10 } }
  expect(fingerprint([first])).toBe(fingerprint([{ options: { max: 30 }, scope: 'repository' }]))
  expect(fingerprint([first, second])).not.toBe(fingerprint([second, first]))
})
