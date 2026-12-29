import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../backend/data-stores/psql/index.mts'

const email = (id: string) => `${id}@example.test`

async function provision(
  member: string,
  address: string,
  operator: string,
  apply = true,
  operation = 'bootstrap',
) {
  const child = Bun.spawn(
    [
      './dist/bootstrap-admin',
      '--operation',
      operation,
      '--operator-id',
      operator,
      '--member-id',
      member,
      ...(apply ? ['--apply'] : []),
    ],
    { stdin: new Blob([`${address}\n`]), stdout: 'pipe', stderr: 'pipe' },
  )
  const [code, out, err] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  expect(out + err).not.toContain('@')
  return { code, out }
}

test('compiled provisioning admits exactly one verified member and rolls back all losing writes', async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.startsWith('/voucha-tmp-fr-bootstrap-'))
    throw new Error('Use a new voucha-tmp-fr-bootstrap-* database')
  const empty = await write(sql`/* checkBootstrapIsolation */ SELECT id FROM users LIMIT 1`)
  expect(empty.rows).toEqual([])
  const first = Bun.randomUUIDv7()
  const second = Bun.randomUUIDv7()
  const operator = Bun.randomUUIDv7()
  await write(sql`/* seedFirstOperators */
    WITH accounts AS (INSERT INTO users(id) VALUES (${first}),(${second}) RETURNING id),
    profiles AS (INSERT INTO user_profiles(user_id,name) SELECT id,'Candidate' FROM accounts)
    INSERT INTO user_emails(user_id,address,locale) SELECT id,id::text||'@example.test','en' FROM accounts
  `)
  expect((await provision(first, email(second), operator)).code).toBe(1)
  expect((await provision(first, email(first), 'invalid')).code).toBe(1)
  await write(
    sql`/* suspendCandidate */ INSERT INTO user_suspensions(user_id,administrator_user_id) VALUES (${first},${second})`,
  )
  expect((await provision(first, email(first), operator)).code).toBe(1)
  await write(sql`/* restoreCandidate */ DELETE FROM user_suspensions WHERE user_id=${first}`)
  await write(
    sql`/* markCandidateClosed */ INSERT INTO account_closures(user_id) VALUES (${first})`,
  )
  expect((await provision(first, email(first), operator)).code).toBe(1)
  await write(
    sql`/* resetCandidateClosureFixture */ DELETE FROM account_closures WHERE user_id=${first}`,
  )
  await write(
    sql`/* simulateExistingAdministrator */ UPDATE users SET role='admin' WHERE id=${second}`,
  )
  expect((await provision(first, email(first), operator)).code).toBe(1)
  await write(
    sql`/* resetAdministratorFixture */ UPDATE users SET role='member' WHERE id=${second}`,
  )
  const rehearsal = await provision(first, email(first), operator, false)
  expect(rehearsal.code).toBe(0)
  expect(JSON.parse(rehearsal.out)).toEqual({ member: first, applied: false })
  const results = await Promise.all([first, second].map(id => provision(id, email(id), operator)))
  expect(results.map(item => item.code).toSorted((left, right) => left - right)).toEqual([0, 1])
  const winner = results[0].code === 0 ? first : second
  const other = winner === first ? second : first
  expect((await provision(other, email(other), operator)).code).toBe(1)
  const admins = await write(
    sql`/* verifyFirstOperator */ SELECT id FROM users WHERE role='admin' LIMIT 2`,
  )
  expect(admins.rows).toEqual([{ id: winner }])
  const events = await write(sql`/* verifyBootstrapEvidence */
    SELECT operator_key,record_key FROM admin_decision_events WHERE decision='bootstrap_admin' LIMIT 2
  `)
  expect(events.rows).toEqual([{ operator_key: operator, record_key: winner }])
  expect((await provision(other, email(other), winner, true, 'unknown')).code).toBe(1)
  expect((await provision(other, email(other), winner, false, 'grant')).code).toBe(0)
  expect((await provision(other, email(other), winner, true, 'grant')).code).toBe(0)
  expect((await provision(other, email(other), winner, true, 'grant')).code).toBe(1)
  const revoke = (target: string, actor: string) =>
    provision(target, email(target), actor, true, 'revoke')
  expect((await revoke(winner, winner)).code).toBe(1)
  const race = await Promise.all([revoke(other, winner), revoke(winner, other)])
  expect(race.filter(result => result.code === 0)).toHaveLength(1)
  const survivor = race[0].code === 0 ? winner : other
  const removed = survivor === winner ? other : winner
  expect((await revoke(survivor, removed)).code).toBe(1)
  const log = await write(sql`/* verifyAdministratorHistory */
    SELECT decision,operator_key,record_key FROM admin_decision_events
    WHERE decision IN ('grant_admin','revoke_admin') ORDER BY id LIMIT 3
  `)
  expect(log.rows).toEqual([
    { decision: 'grant_admin', operator_key: winner, record_key: other },
    { decision: 'revoke_admin', operator_key: survivor, record_key: removed },
  ])
  expect(
    (await write(sql`/* remainingAdministrator */ SELECT id FROM users WHERE role='admin' LIMIT 2`))
      .rows,
  ).toEqual([{ id: survivor }])
  // Even external role removal must not turn bootstrap into a recovery backdoor.
  await write(sql`/* simulateRoleRemoval */ UPDATE users SET role='member' WHERE id=${survivor}`)
  expect((await provision(other, email(other), operator)).code).toBe(1)
  expect(
    (
      await write(
        sql`/* verifyFailedClaimRollback */ SELECT id FROM users WHERE role='admin' LIMIT 1`,
      )
    ).rows,
  ).toEqual([])
})
