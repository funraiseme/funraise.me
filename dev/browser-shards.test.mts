import { expect, test } from 'bun:test'
import { runBrowserShards } from './browser-shards.mts'

const stores = {
  VALKEY_URL: 'redis://127.0.0.1:6379',
  BROWSER_VALKEY_URL: 'redis://127.0.0.1:6380',
  VALKEY_SESSION_URL: 'redis://127.0.0.1:9000',
  DATABASE_URL: 'postgres://localhost/voucha-tmp-browser',
}

test('the default command runs both Chromium shards with independent session and queue stores', () => {
  const calls: unknown[] = []
  const result = runBrowserShards([], stores, (args, env) => {
    calls.push([args, env.DATABASE_URL, env.VALKEY_URL, env.VALKEY_SESSION_URL])
    return 0
  })
  expect(result).toBe(0)
  expect(calls).toEqual([
    [
      ['--project=chromium', '--shard=1/2'],
      stores.DATABASE_URL,
      stores.VALKEY_URL,
      stores.VALKEY_URL,
    ],
    [
      ['--project=chromium', '--shard=2/2'],
      stores.DATABASE_URL,
      stores.BROWSER_VALKEY_URL,
      stores.BROWSER_VALKEY_URL,
    ],
  ])
})

test('CI can run a single shard and propagate its failure', () => {
  const calls: unknown[] = []
  const result = runBrowserShards(['--project=webkit', '--shard=2/2'], stores, (args, env) => {
    calls.push([args, env.VALKEY_URL])
    return 7
  })
  expect(result).toBe(7)
  expect(calls).toEqual([[['--project=webkit', '--shard=2/2'], stores.BROWSER_VALKEY_URL]])
})

test('a failed first shard stops the local run', () => {
  const calls: string[][] = []
  expect(
    runBrowserShards(['--project=firefox'], stores, args => {
      calls.push(args)
      return 1
    }),
  ).toBe(1)
  expect(calls).toEqual([['--project=firefox', '--shard=1/2']])
})

test('invalid or shared Valkey stores fail before either shard starts', () => {
  let starts = 0
  const start = () => ++starts
  expect(() => runBrowserShards([], { ...stores, VALKEY_URL: '' }, start)).toThrow('VALKEY_URL')
  for (const value of [
    '',
    'bad URL',
    'http://localhost:6380',
    'redis://localhost',
    'redis://127.0.0.1:6379/2',
  ]) {
    expect(() => runBrowserShards([], { ...stores, BROWSER_VALKEY_URL: value }, start)).toThrow(
      'VALKEY_URL',
    )
  }
  expect(starts).toBe(0)
})

test('invalid project or shard arguments cannot silently skip tests', () => {
  for (const argument of ['--project=safari', '--shard=1/3', '--other']) {
    expect(() => runBrowserShards([argument], stores, () => 0)).toThrow('--help')
  }
})
