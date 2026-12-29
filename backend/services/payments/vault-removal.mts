import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { paymentProvider, sandbox } from './gateway.mts'

type Removal = { id: string; vault_token: string }

async function removeMethod({ id, vault_token }: Removal) {
  // The SDK can also synthesize a notFoundError for an invalid path segment.
  if (!/^[a-zA-Z0-9_-]+$/u.test(vault_token)) throw new Error('Unsupported method')
  try {
    await sandbox().paymentMethod.delete(vault_token)
  } catch (err) {
    // A previous successful delete may have lost its response before we acknowledged it.
    if (!(err instanceof Error && 'type' in err && err.type === 'notFoundError')) throw err
  }
  return id
}

export async function processVaultRemovals() {
  if (paymentProvider() !== 'braintree_sandbox') return null
  // Claim before network I/O. A crash leaves the method eligible after the delay.
  const { rows } = await write<Removal>(sql`/* claimVaultRemovals */
    WITH candidates AS (
      SELECT id, available_at FROM vault_removals
      WHERE available_at <= statement_timestamp()
      ORDER BY available_at, id LIMIT 8
    )
    UPDATE vault_removals v SET available_at = statement_timestamp() + interval '15 minutes'
    FROM candidates c WHERE v.id = c.id AND v.available_at = c.available_at
    RETURNING v.id, v.vault_token
  `)
  const results = await Promise.allSettled(rows.map(removeMethod))
  const done = results.flatMap(result => (result.status === 'fulfilled' ? [result.value] : []))
  if (done.length < rows.length) console.error('Vault removal pending')
  if (done.length)
    await write(sql`/* acknowledgeVaultRemovals */
    DELETE FROM vault_removals WHERE id = ANY(${done}::uuid[])
  `)
  return null
}
