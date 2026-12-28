import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { type Review, verifyReviews } from './reviewed-settings.mts'

type Declaration = { scope?: string; severity?: string; options?: Record<string, unknown> }
type Reference = {
  revision: string
  reviews: Review[]
  localScopes: Record<string, unknown[]>
  otherRules: string[]
  advisory: string[]
  upstreamAdvisory: string[]
  exact: Record<string, Declaration>
  sharedOptions: Record<string, Record<string, unknown>>
  differences: { reason: string; rules: string[] }[]
}

export function declarations(repository: string) {
  const groups = new Map<string, Declaration[]>()
  const cwd = join(repository, '.no-mistakes/rules')
  const files = new Bun.Glob('**/*.{yml,yaml}').scanSync({ cwd, absolute: true })
  for (const path of [...files].toSorted()) {
    const rules: unknown = parse(readFileSync(path, 'utf8'))
    assert(Array.isArray(rules), `Expected a list of rules in ${path}`)
    for (const entry of rules) {
      assert(entry && typeof entry === 'object', `Invalid declaration in ${path}`)
      const {
        name: _name,
        rule,
        ...settings
      }: { name?: string; rule?: string } & Declaration = entry
      assert(typeof rule === 'string' && rule.length, `Missing rule ID in ${path}`)
      const group = groups.get(rule) ?? []
      group.push(settings)
      groups.set(rule, group)
    }
  }
  assert(groups.size, `No policy declarations in ${cwd}`)
  return groups
}

function compare(expected: Set<string>, actual: Set<string>, source: string) {
  const missing = [...expected].filter(id => !actual.has(id))
  assert(!missing.length, `${source} missing rules: ${missing.join(', ')}`)
}

function verifyScopes(groups: Map<string, Declaration[]>, reference: Reference) {
  for (const id of Object.keys(reference.localScopes)) {
    assert(groups.has(id) && !Object.hasOwn(reference.exact, id), `Stale scope entry for ${id}`)
  }
  for (const [id, group] of groups) {
    if (Object.hasOwn(reference.exact, id)) continue
    const scopes = group.map(({ severity: _level, options: _options, ...scope }) => scope)
    const expected = reference.localScopes[id] ?? ['repository']
    const expanded = expected.map(scope => (scope === 'repository' ? { scope } : scope))
    assert.deepEqual(scopes, expanded, `Review declaration count and file scopes for ${id}`)
  }
}

function verifySettings(repository: string, reference: Reference, local: boolean) {
  const groups = declarations(repository)
  if (local) verifyScopes(groups, reference)
  const advisory = local ? reference.advisory : reference.upstreamAdvisory
  const actualAdvisory: string[] = []
  for (const [id, group] of groups) {
    for (const { severity } of group) {
      if (severity === 'advisory') actualAdvisory.push(id)
      else assert(severity === undefined || severity === 'error', `Unexpected severity for ${id}`)
    }
  }
  assert.deepEqual(
    actualAdvisory.toSorted(),
    advisory.toSorted(),
    `Review advisory rules in ${repository}`,
  )

  function single(id: string) {
    const group = groups.get(id)
    assert(group?.length === 1, `${repository} expected one declaration for ${id}`)
    const [settings] = group
    const { severity: _severity, ...policy } = settings
    return policy
  }

  for (const [id, policy] of Object.entries(reference.exact)) {
    assert.deepEqual(single(id), policy, `${repository} differs from the pinned policy for ${id}`)
  }
  for (const [id, options] of Object.entries(reference.sharedOptions)) {
    const actual = single(id).options
    assert(actual && Object.keys(options).length, `Missing settings for ${id}`)
    for (const [key, value] of Object.entries(options)) {
      assert.deepEqual(actual[key], value, `${repository} differs from the pinned ${id}.${key}`)
    }
  }
  return groups
}

export function checkStandards(root: string, checkout?: string) {
  const reference: Reference = parse(
    readFileSync(join(root, 'static-code-analysis/vouchington.yml'), 'utf8'),
  )
  assert(/^[0-9a-f]{40}$/u.test(reference.revision))
  const policies = Object.keys(reference.exact)
  const adapted = Object.keys(reference.sharedOptions)
  const all = [...reference.otherRules, ...policies, ...adapted]
  const expected = new Set(all)
  assert(
    policies.length && adapted.length && expected.size === all.length,
    'Empty or duplicate rule IDs',
  )
  const upstream = checkout ? verifySettings(checkout, reference, false) : undefined
  if (upstream) {
    const ids = new Set(upstream.keys())
    compare(ids, expected, 'Reference inventory')
    compare(expected, ids, 'Supplied checkout')
  }
  const local = verifySettings(root, reference, true)
  for (const { reason, rules } of reference.differences) {
    assert(reason.trim() && rules.length, 'Document each difference')
    for (const id of rules) {
      assert(expected.delete(id), `Unknown or repeated difference: ${id}`)
      assert(!local.has(id), `Remove obsolete difference: ${id}`)
    }
  }
  compare(expected, new Set(local.keys()), 'Local policy')
  const reviewed = new Set([...expected].filter(id => !Object.hasOwn(reference.exact, id)))
  verifyReviews(reference.reviews, reviewed, local, upstream)
  return `Verified ${expected.size} shared rule IDs against ${reference.revision}, ${all.length - expected.size} documented differences. Checked ${policies.length} complete declarations and common options for ${adapted.length} rules. Verified ${reviewed.size} reviewed adaptations.`
}

if (import.meta.main) console.info(checkStandards('.', process.argv[2]))
