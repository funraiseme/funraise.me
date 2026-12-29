import { expect, test } from 'bun:test'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { bootstrapAdmin } from './bootstrap.mts'

test('a bootstrap rehearsal checks the verified address without retaining a promotion or event', async () => {
  const member = Bun.randomUUIDv7()
  const operator = Bun.randomUUIDv7()
  const email = `${member}@example.test`
  await write(sql`/* seedBootstrapRehearsal */
    WITH account AS (INSERT INTO users (id) VALUES (${member}) RETURNING id),
    profile AS (INSERT INTO user_profiles (user_id,name) SELECT id,'Operator' FROM account)
    INSERT INTO user_emails (user_id,address,locale) SELECT id,${email},'en' FROM account
  `)
  try {
    const input = { operator, member, email, apply: false }
    expect(await bootstrapAdmin({ ...input, email: 'unverified@example.test' })).toBe(false)
    expect(await bootstrapAdmin({ ...input, operation: 'grant' })).toBe(false)
    expect(await bootstrapAdmin({ ...input, operation: 'revoke', operator: member })).toBe(false)
    const eligible = await write(sql`/* checkRehearsalEligibility */
      SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM users WHERE role='admin')
      AND NOT EXISTS (SELECT 1 FROM admin_decision_events WHERE decision='bootstrap_admin')
    `)
    expect(await bootstrapAdmin(input)).toBe(eligible.rowCount === 1)
    const after = await write(sql`/* checkRehearsalState */
      SELECT role FROM users WHERE id=${member}
      AND NOT EXISTS (SELECT 1 FROM admin_decision_events WHERE operator_key=${operator})
    `)
    expect(after.rows).toEqual([{ role: 'member' }])
  } finally {
    await write(sql`/* cleanupBootstrapRehearsal */ DELETE FROM users WHERE id=${member}`)
  }
})
