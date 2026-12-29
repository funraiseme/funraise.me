import { addAbortSignal } from 'node:stream'
import type braintree from 'braintree'
import sql from 'sql-template-strings'
import { write } from '../../data-stores/psql/index.mts'
import { paymentProvider, sandbox } from './gateway.mts'

function normalize(row: braintree.Transaction) {
  if (
    !row ||
    row.status !== 'settled' ||
    row.currencyIsoCode !== 'USD' ||
    typeof row.amount !== 'string' ||
    !/^(0|[1-9]\d{0,15})\.\d{2}$/u.test(row.amount) ||
    typeof row.id !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,128}$/u.test(row.id)
  )
    throw new Error('Unsupported processor row')
  const cents = row.amount.replace('.', '')
  if (row.type === 'sale')
    return {
      reference: `settlement:${row.id}`,
      sale: row.id,
      order_id: row.orderId ?? '',
      kind: 'settlement',
      cents,
    }
  if (row.type === 'credit' && row.refundedTransactionId)
    return {
      reference: `adjustment:${row.id}`,
      sale: row.refundedTransactionId,
      order_id: null,
      kind: 'refund',
      cents,
    }
  throw new Error('Unlinked processor entry')
}

async function compareRecent() {
  // Allow the settlement and refund workers to post fresh movements first.
  const end = new Date(Date.now() - 15 * 60_000)
  const start = new Date(end.getTime() - 86400_000)
  const stream = sandbox().transaction.search(query => query.settledAt().between(start, end))
  const entries = new Map<string, ReturnType<typeof normalize>>()
  for await (const item of addAbortSignal(AbortSignal.timeout(30_000), stream)) {
    const transaction: braintree.Transaction = item
    const entry = normalize(transaction)
    if (entries.size >= 1000 || entries.has(entry.reference)) throw new Error('Incomplete report')
    entries.set(entry.reference, entry)
  }
  if (!entries.size) return true
  const result = await write(sql`/* compareProcessorReport */
   SELECT x.reference FROM jsonb_to_recordset(${JSON.stringify([...entries.values()])}::jsonb)
    AS x(reference text, sale text, order_id text, kind text, cents bigint)
   WHERE NOT EXISTS (
     SELECT 1 FROM payment_entries e JOIN payment_charges c ON c.id=e.charge_id
     JOIN card_pledges p USING(owner_user_id,petition_id,charity_id)
     JOIN payment_methods m USING(owner_user_id,card_id)
     WHERE e.event_reference=x.reference AND e.kind::text=x.kind AND e.usd_minor_units=x.cents
       AND c.state='settled' AND c.provider_reference=x.sale AND m.provider='braintree_sandbox'
       AND (x.order_id IS NULL OR c.id::text=x.order_id)
   ) LIMIT 1
 `)
  return !result.rowCount
}

// A processor discrepancy is evidence for review, never permission to retry a sale.
export async function checkProcessorReport() {
  if (paymentProvider() !== 'braintree_sandbox') return null
  try {
    if (!(await compareRecent())) console.error('Processor report discrepancy')
  } catch {
    console.error('Processor report unavailable')
  }
  return null
}
