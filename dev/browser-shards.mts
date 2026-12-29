import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

function endpoint(value: string) {
  const url = URL.parse(value)
  if (!url?.hostname || !['redis:', 'rediss:', 'valkey:', 'valkeys:'].includes(url.protocol))
    throw new Error('Set VALKEY_URL and BROWSER_VALKEY_URL to valid Valkey endpoints')
  const host = url.hostname.toLowerCase()
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(host)
  // GlideMQ selects its server by host and port, regardless of credentials or database path.
  return `${local ? 'localhost' : host}:${Number(url.port || 6379)}`
}

export function runBrowserShards(
  args: string[],
  env: NodeJS.ProcessEnv,
  run: (options: string[], variables: NodeJS.ProcessEnv) => number,
) {
  let project: string | undefined
  let shard: string | undefined
  for (const arg of args) {
    if (!project && /^--project=(chromium|firefox|webkit)$/u.test(arg)) project = arg
    else if (!shard && /^--shard=[12]\/2$/u.test(arg)) shard = arg
    else throw new Error('Invalid or duplicate option. See bun run e2e --help')
  }
  const first = env.VALKEY_URL ?? ''
  const second = env.BROWSER_VALKEY_URL ?? ''
  if (endpoint(first) === endpoint(second))
    throw new Error('VALKEY_URL and BROWSER_VALKEY_URL must point to separate Valkey instances')
  for (const [index, url] of [first, second].entries()) {
    const selection = `--shard=${index + 1}/2`
    if (shard && shard !== selection) continue
    const result = run([project ?? '--project=chromium', selection], {
      ...env,
      VALKEY_URL: url,
      VALKEY_SESSION_URL: url,
    })
    if (result !== 0) return result
  }
  return 0
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  if (args.includes('--help') || args.includes('-h')) {
    console.info('bun run e2e [--project=chromium|firefox|webkit] [--shard=1/2|2/2]')
    console.info(
      'Set DATABASE_URL, VALKEY_URL and BROWSER_VALKEY_URL. Defaults to both Chromium shards.',
    )
  } else if (args.includes('--version')) {
    console.info(createRequire(import.meta.url)('@playwright/test/package.json').version)
  } else {
    try {
      process.exitCode = runBrowserShards(args, process.env, (options, env) => {
        const child = spawnSync('bun', ['run', 'e2e:browser', ...options], {
          env,
          stdio: 'inherit',
        })
        if (child.error) throw child.error
        return child.status ?? 1
      })
    } catch (err) {
      console.error(err instanceof Error ? err.message : 'Browser run failed')
      process.exitCode = 1
    }
  }
}
