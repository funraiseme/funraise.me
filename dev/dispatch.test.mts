import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

import assert from 'node:assert/strict'

function map(value: unknown): Record<string, unknown> {
  assert(value && typeof value === 'object' && !Array.isArray(value))
  return Object.fromEntries(Object.entries(value))
}

const workflow = map(
  Bun.YAML.parse(readFileSync('.github/workflows/dispatch-completed-deploy.yml', 'utf8')),
)
const dispatch = map(map(workflow.jobs).dispatch)
assert(Array.isArray(dispatch.steps))
const [check, mint, send] = dispatch.steps.map(map)
const source = { SOURCE_SHA: 'a'.repeat(40), RUN_ID: '52438741553', ATTEMPT: '2' }

test('only a successful CI push at current main can mint the receiver token', () => {
  expect(workflow.on).toEqual({
    workflow_run: { workflows: ['CI'], types: ['completed'], branches: ['main'] },
  })
  expect(workflow.permissions).toEqual({})
  expect(dispatch.environment).toBe('staging-dispatch')
  expect(dispatch.permissions).toEqual({ actions: 'read' })
  expect(
    String(dispatch.if)
      .trim()
      .split(/\s*&&\s*/u),
  ).toEqual([
    "vars.DISPATCH_APP_CLIENT_ID != ''",
    "github.repository == 'funraiseme/funraise.me'",
    "github.event.workflow_run.conclusion == 'success'",
    "github.event.workflow_run.event == 'push'",
    "github.event.workflow_run.path == '.github/workflows/ci.yml'",
    'github.event.workflow_run.head_repository.full_name == github.repository',
    "github.event.workflow_run.head_branch == 'main'",
    'github.event.workflow_run.head_sha == github.sha',
  ])
  expect(dispatch.steps).toHaveLength(3)
  expect(mint.uses).toMatch(/^actions\/create-github-app-token@[0-9a-f]{40}$/u)
  expect(mint.with).toEqual({
    'client-id': '${{ vars.DISPATCH_APP_CLIENT_ID }}',
    'private-key': '${{ secrets.DISPATCH_APP_PRIVATE_KEY }}',
    owner: 'funraiseme',
    repositories: 'funraiseme-infra',
    'permission-contents': 'write',
  })
})

function run(script: unknown, response = {}) {
  assert(typeof script === 'string')
  const stub = `gh() {
    case "$*" in
      'api --method GET repos/funraiseme/funraise.me/actions/runs/52438741553/artifacts -f name=funraise-staging-2') echo "$RESPONSE" ;;
      'api --method POST repos/funraiseme/funraiseme-infra/dispatches --input -') cat ;;
      *) return 1 ;;
    esac
  }`
  return spawnSync('bash', ['-c', `${stub}\n${script}`], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, ...source, RESPONSE: JSON.stringify(response) },
  })
}

test('a partial rerun cannot reuse an earlier release artifact', () => {
  const artifact = {
    name: 'funraise-staging-2',
    expired: false,
    workflow_run: { id: 52438741553, head_sha: source.SOURCE_SHA },
  }
  const response = { total_count: 1, artifacts: [artifact] }
  expect(run(check.run, response).status).toBe(0)
  expect(run(check.run, { total_count: 0, artifacts: [] }).status).toBe(1)
  for (const change of [{ name: 'funraise-staging-1' }, { expired: true }, { workflow_run: {} }]) {
    expect(run(check.run, { ...response, artifacts: [{ ...artifact, ...change }] }).status).toBe(1)
  }
})

test('the receiver gets only the exact revision, run and attempt as strings', () => {
  const result = run(send.run)
  expect(result.status).toBe(0)
  expect(JSON.parse(result.stdout)).toEqual({
    event_type: 'funraise-candidate-v1',
    client_payload: {
      source_sha: source.SOURCE_SHA,
      run_id: source.RUN_ID,
      attempt: source.ATTEMPT,
    },
  })
})
