import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

function source(file: string) {
  return readFileSync(file, 'utf8')
}

function object(value: unknown): Record<string, unknown> {
  assert(
    value && typeof value === 'object' && !Array.isArray(value),
    'Expected a configuration map',
  )
  return Object.fromEntries(Object.entries(value))
}

function list(value: unknown): unknown[] {
  assert(Array.isArray(value), 'Expected a configuration list')
  return value
}

function names(value: unknown) {
  const items = list(value)
  assert(
    items.every(item => typeof item === 'string'),
    'Expected a list of package names',
  )
  assert.equal(new Set(items).size, items.length, 'Duplicate first-party package')
  return new Set(items)
}

const bot = object(Bun.YAML.parse(source('.github/dependabot.yml')))
const updates = list(bot.updates).map(object)
const ecosystems = updates.map(update => {
  const ecosystem = update['package-ecosystem']
  assert(typeof ecosystem === 'string' && typeof update.directory === 'string')
  return `${ecosystem}:${update.directory}`
})
assert.deepEqual(
  new Set(ecosystems),
  new Set(['bun:/', 'github-actions:/', 'docker:/', 'opentofu:/infra']),
)
assert.equal(ecosystems.length, new Set(ecosystems).size, 'Overlapping update roots')
const install = object(object(Bun.TOML.parse(source('bunfig.toml'))).install)
const age = install.minimumReleaseAge
assert(typeof age === 'number' && age >= 604800, 'Keep the seven-day Bun install cooldown')
const exceptions = names(install.minimumReleaseAgeExcludes)
for (const update of updates) {
  const cooldown = object(update.cooldown)
  const bun = update['package-ecosystem'] === 'bun'
  assert.equal(object(update.schedule).interval, 'daily')
  assert.equal(update['open-pull-requests-limit'], 5)
  assert(typeof cooldown['default-days'] === 'number' && cooldown['default-days'] * 86400 >= age)
  assert.deepEqual(
    names(cooldown.exclude ?? []),
    bun ? exceptions : new Set(),
    'Cooldown exceptions must match bunfig.toml',
  )
  if (bun)
    assert.deepEqual(names(object(object(update.groups)['first-party']).patterns), exceptions)
}

const manifest = object(JSON.parse(source('package.json')))
assert(
  !('resolutions' in manifest || 'overrides' in manifest),
  'Dependency overrides are prohibited',
)
const workflow = object(Bun.YAML.parse(source('.github/workflows/ci.yml')))
const setup = list(object(object(workflow.jobs).verify).steps)
  .map(object)
  .find(step => typeof step.uses === 'string' && step.uses.startsWith('oven-sh/setup-bun@'))
const version = object(setup?.with)['bun-version']
assert(typeof version === 'string' && /^\d+\.\d+\.\d+$/u.test(version), 'Pin a Bun release in CI')
assert.equal(manifest.packageManager, `bun@${version}`, 'Keep CI and packageManager in sync')
const staging = object(Bun.YAML.parse(source('.github/workflows/staging.yml')))
const jobs = object(staging.jobs)
assert.equal(object(staging.concurrency)['cancel-in-progress'], false)
assert.equal(object(jobs.promote).needs, 'publish')
for (const [job, phases] of [
  ['publish', ['check', 'publish']],
  ['promote', ['check', 'promote', 'edge']],
] as const) {
  const release = object(jobs[job])
  assert.equal(release.environment, 'staging')
  const steps = list(release.steps).map(object)
  const commands = steps.filter(step => typeof step.run === 'string')
  assert.deepEqual(
    commands.map(step => {
      assert.equal(step.if, undefined, 'Release gates must run on success')
      return String(step.run).trim().split('\n').at(-1)
    }),
    phases.map(phase => `bash ci/staging.sh ${phase}`),
  )
  if (job === 'publish') {
    const bun = steps.find(step => String(step.uses).startsWith('oven-sh/setup-bun@'))
    assert.equal(object(bun?.with)['bun-version'], version)
  }
}
const base = source('Dockerfile').split(/\s+/u)[1]
assert(base.startsWith(`oven/bun:${version}@sha256:`), 'Match the CI Bun version in Dockerfile')
assert(/@sha256:[a-f0-9]{64}$/u.test(base), 'Pin the Bun image digest')

// No Mistakes checks registry-only dependency specs. Also reject custom registry overrides
// and require the default registry tuple with SHA-512 integrity for every resolved package.
assert(!('registry' in install || 'scopes' in install), 'Use the default npm registry')
const lock = object(Bun.JSONC.parse(source('bun.lock')))
const packages = Object.entries(object(lock.packages))
assert(packages.length > 0, 'Expected resolved packages')
for (const [key, entry] of packages) {
  const [name, registry, , digest] = list(entry)
  assert(
    typeof name === 'string' &&
      /^(?:@[\w.-]+\/)?[\w.-]+@\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/u.test(name),
    `Expected a resolved registry version for ${key}`,
  )
  assert.equal(registry, '', `Unexpected registry override for ${key}`)
  assert(
    typeof digest === 'string' && /^sha512-[A-Za-z0-9+/]{86}==$/u.test(digest),
    `Missing SHA-512 integrity for ${key}`,
  )
}
