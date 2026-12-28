import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runAstGrepExamples } from 'vouchington-tooling/ast-grep-examples'
import { astGrepPackPaths } from 'vouchington-tooling/ast-grep-pack'
import { parse, stringify } from 'yaml'

const packs = [astGrepPackPaths(), { rules: 'ast-grep-rules', config: 'sgconfig.yml' }]
const rules: string[] = []
for (const pack of packs) {
  if (runAstGrepExamples(pack) !== 0) throw new Error(`Invalid examples in ${pack.rules}`)
  for (const name of readdirSync(pack.rules)) {
    if (!/\.ya?ml$/u.test(name)) continue
    const { examples, ...rule } = parse(readFileSync(join(pack.rules, name), 'utf8'))
    if (!examples?.length) throw new Error(`Missing examples in ${name}`)
    rules.push(stringify(rule))
  }
}
const scan = spawnSync(
  'ast-grep',
  [
    'scan',
    '--globs',
    '!node_modules/**',
    '--globs',
    '!web/.next/**',
    '--globs',
    '!dist/**',
    '--inline-rules',
    rules.join('---\n'),
  ],
  { stdio: 'inherit' },
)
if (scan.error) throw scan.error
process.exitCode = scan.status ?? 1
