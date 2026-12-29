import { parseArgs } from 'node:util'
import { psql } from '../../data-stores/psql/index.mts'
import { bootstrapAdmin } from '../../services/admin/bootstrap.mts'

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu
try {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      'operator-id': { type: 'string' },
      'member-id': { type: 'string' },
      operation: { type: 'string', default: 'bootstrap' },
      apply: { type: 'boolean', default: false },
    },
  })
  const { operation } = values
  if (operation !== 'bootstrap' && operation !== 'grant' && operation !== 'revoke')
    throw new Error('Invalid operation')
  const member = values['member-id']
  const operator = values['operator-id']
  if (!operator || !member || !uuid.test(operator) || !uuid.test(member) || process.stdin.isTTY)
    throw new Error('Invalid operator input')
  const email = (await Bun.stdin.text()).trim().toLowerCase()
  if (!email || email.length > 254 || /\s/u.test(email)) throw new Error('Invalid address')
  const ok = await bootstrapAdmin({ operation, member, operator, email, apply: values.apply })
  if (!ok) throw new Error('Not eligible')
  console.info(JSON.stringify({ member, applied: values.apply }))
} catch {
  console.error(
    'Administrator change refused. Check the database, operator and verified member IDs, address on stdin, and existing administrators.',
  )
  process.exitCode = 1
} finally {
  await psql.close()
}
