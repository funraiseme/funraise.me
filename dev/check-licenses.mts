import assert from 'node:assert/strict'
import {
  existsSync,
  mkdtempDisposableSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { check } from 'no-mistakes'
import {
  parsePnpmLicenseReport,
  type PnpmLicenseReportEntry,
} from 'vouchington-tooling/dependency-license-policy'

// Vouchington static-code-analysis/dependency-license-policy/policy.mts.
// Keep SPDX parsing and the exception semantics in No Mistakes.
const policy = {
  inputPath: 'licenses.json',
  rejectCustomLicenseReferences: true,
  exactExceptionRequirements: true,
  allowDeprecatedLicenseIds: true,
  reportStaleExceptions: false,
  deniedLicenseIds: ['UNLICENSED', 'Unknown', ''],
  deniedLicensePrefixes: ['GPL', 'AGPL', 'LGPL', 'EPL', 'CDDL', 'SSPL', 'BUSL', 'MPL'],
  licenseAliases: {
    'SIL OPEN FONT LICENSE': 'OFL-1.1',
    'FSL-1.1-Apache-2.0': 'FSL-1.1-ALv2',
  },
  exceptions: [
    {
      license: 'MPL-2.0',
      reason: 'Vouchington permits unmodified MPL-2.0 dependencies under its file-level policy.',
    },
    {
      license: 'LGPL-3.0-or-later',
      packages: [
        '@img/sharp-libvips-darwin-arm64',
        '@img/sharp-libvips-darwin-x64',
        '@img/sharp-libvips-linux-arm',
        '@img/sharp-libvips-linux-arm64',
        '@img/sharp-libvips-linux-ppc64',
        '@img/sharp-libvips-linux-riscv64',
        '@img/sharp-libvips-linux-s390x',
        '@img/sharp-libvips-linux-x64',
        '@img/sharp-libvips-linuxmusl-arm64',
        '@img/sharp-libvips-linuxmusl-x64',
        '@img/sharp-wasm32',
        '@img/sharp-win32-arm64',
        '@img/sharp-win32-ia32',
        '@img/sharp-win32-x64',
      ],
      reason:
        'Vouchington scopes the libvips component exception to these unmodified sharp bundles.',
    },
  ],
}

type Manifest = {
  name: string
  version?: string
  license?: unknown
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  peerDependenciesMeta?: Record<string, { optional?: boolean }>
}

function dependencies(path: string, pkg: Manifest) {
  const lookup = createRequire(path).resolve
  const modules = resolve('node_modules')
  const files: string[] = []
  const names = Object.keys({
    ...pkg.dependencies,
    ...pkg.optionalDependencies,
    ...pkg.peerDependencies,
  })
  for (const name of names) {
    // Read manifests without evaluating package entrypoints or relying on their exports.
    const location = lookup
      .paths(name)
      ?.find(
        base =>
          (base === modules || base.startsWith(modules + sep)) &&
          existsSync(join(base, name, 'package.json')),
      )
    if (!location) {
      if (
        pkg.optionalDependencies?.[name] ||
        (!pkg.dependencies?.[name] && pkg.peerDependenciesMeta?.[name]?.optional)
      )
        continue
      throw new Error(`Missing production dependency ${name} required by ${pkg.name}`)
    }
    const file = realpathSync(join(location, name, 'package.json'))
    assert(file.startsWith(modules + sep), `Dependency outside the local install: ${name}`)
    files.push(file)
  }
  return files
}

function collect() {
  const root = resolve('package.json')
  const files = new Set([root])
  const groups = new Map<string, PnpmLicenseReportEntry[]>()
  // Set iteration visits newly discovered manifests, including nested versions and installed peers.
  for (const file of files) {
    const pkg: Manifest = JSON.parse(readFileSync(file, 'utf8'))
    for (const child of dependencies(file, pkg)) files.add(child)
    if (file === root) continue
    assert(pkg.name && pkg.version, `Missing package identity in ${file}`)
    const license = typeof pkg.license === 'string' ? pkg.license : 'Unknown'
    const entries = groups.get(license) ?? []
    entries.push({ name: pkg.name, versions: [pkg.version] })
    groups.set(license, entries)
  }
  assert(groups.size, 'No production dependencies found')
  return { count: files.size - 1, report: parsePnpmLicenseReport(Object.fromEntries(groups)) }
}

const { count, report } = collect()
using scratch = mkdtempDisposableSync(join(tmpdir(), 'funraise-licenses-'))
const rule = 'dependency-license-policy'
const rules = [{ rule, scope: 'repository', options: policy }]
writeFileSync(join(scratch.path, policy.inputPath), JSON.stringify(report))
writeFileSync(join(scratch.path, '.no-mistakes.yml'), JSON.stringify({ rules }))
const findings = await check({ root: scratch.path, only: [rule] })
assert(!findings.incomplete?.length, JSON.stringify(findings.incomplete))
if (findings.rules.length) {
  for (const issue of findings.rules) console.error(issue.message)
  process.exitCode = 1
} else {
  console.info(
    `Verified licenses for ${count} installed production packages on ${process.platform}/${process.arch}.`,
  )
}
