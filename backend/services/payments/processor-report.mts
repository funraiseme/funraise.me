import { once } from 'node:events'
import { addAbortSignal, type Readable } from 'node:stream'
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

const minute = 60_000
const searchLimit = 50_000

// The SDK exposes searchResponse on the ready event, before fetching details.
// Its TypeScript declaration only describes the underlying Readable.
function hasCount(value: unknown): value is { length: () => unknown } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'length' in value &&
    typeof value.length === 'function'
  )
}

async function resultCount(stream: Readable, signal: AbortSignal) {
  await once(stream, 'ready', { signal })
  const response = 'searchResponse' in stream ? stream.searchResponse : null
  if (!hasCount(response)) throw new Error('Missing result count')
  const count: unknown = response.length()
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 || count > searchLimit)
    throw new Error('Invalid result count')
  return count
}

async function comparePage(entries: ReturnType<typeof normalize>[]) {
  const result = await write(sql`/* compareProcessorReport */
   INSERT INTO processor_discrepancies(event_reference,kind,expected_minor_units)
   SELECT x.reference,x.kind::ledger_kinds,x.cents FROM jsonb_to_recordset(${JSON.stringify(entries)}::jsonb)
    AS x(reference text, sale text, order_id text, kind text, cents bigint)
   WHERE NOT EXISTS (
     SELECT 1 FROM payment_entries e JOIN payment_charges c ON c.id=e.charge_id
     JOIN card_pledges p USING(owner_user_id,petition_id,charity_id)
     JOIN payment_methods m USING(owner_user_id,card_id)
     WHERE e.event_reference=x.reference AND e.kind::text=x.kind AND e.usd_minor_units=x.cents
       AND c.state='settled' AND c.provider_reference=x.sale AND m.provider='braintree_sandbox'
       AND (x.order_id IS NULL OR c.id::text=x.order_id)
   ) ORDER BY x.reference,x.cents
   ON CONFLICT (event_reference,expected_minor_units) WHERE resolved_at IS NULL
   DO UPDATE SET last_seen_at=greatest(processor_discrepancies.last_seen_at,excluded.last_seen_at)
 `)
  return !result.rowCount
}

async function compareWindow(start: number, end: number, signal: AbortSignal): Promise<boolean> {
  signal.throwIfAborted()
  // Braintree adds one minute to the exclusive maximum. Keep [start,end)
  // disjoint when a saturated search must be retried in smaller windows.
  const stream = sandbox().transaction.search(query =>
    query.settledAt().between(new Date(start), new Date(end - minute)),
  )
  const count = await resultCount(stream, signal)
  if (count === searchLimit) {
    stream.destroy()
    const middle = start + Math.floor((end - start) / (2 * minute)) * minute
    if (middle === start) throw new Error('Saturated settlement minute')
    const earlier = await compareWindow(start, middle, signal)
    return (await compareWindow(middle, end, signal)) && earlier
  }

  const seen = new Set<string>()
  let page: ReturnType<typeof normalize>[] = []
  let matched = true
  for await (const item of addAbortSignal(signal, stream)) {
    const transaction: braintree.Transaction = item
    const entry = normalize(transaction)
    if (seen.size >= count || seen.has(entry.reference)) throw new Error('Incomplete report')
    seen.add(entry.reference)
    page.push(entry)
    if (page.length === 500) {
      if (!(await comparePage(page))) matched = false
      page = []
    }
  }
  if (seen.size !== count) throw new Error('Incomplete report')
  if (page.length && !(await comparePage(page))) matched = false
  signal.throwIfAborted()
  return matched
}

const day = 1440 * minute

async function firstUnchecked(start: number) {
  // Persist the initial boundary before contacting Braintree. A failed first scan
  // must remain recoverable even if the next worker starts days later.
  await write(sql`/* initializeProcessorCoverage */
    INSERT INTO processor_report_checkpoints(provider,next_start_at)
    VALUES ('braintree_sandbox',${new Date(start)}) ON CONFLICT (provider) DO NOTHING
  `)
  const { rows } = await write<{ next_start_at: Date }>(sql`/* processorCoverage */
    SELECT next_start_at FROM processor_report_checkpoints WHERE provider='braintree_sandbox'
  `)
  return rows[0].next_start_at.getTime()
}

async function inspectWindow(start: number, end: number, signal: AbortSignal) {
  try {
    // A complete comparison may disagree. Report it without blocking review
    // of later days or authorizing any charge.
    if (!(await compareWindow(start, end, signal))) console.error('Processor report discrepancy')
    return true
  } catch {
    console.error('Processor report unavailable')
    return false
  }
}

export async function checkProcessorReport() {
  if (paymentProvider() !== 'braintree_sandbox') return null
  try {
    // Allow settlement and refund workers to post fresh movements first.
    const attempted = new Date(Date.now())
    const end = (Math.floor(attempted.getTime() / minute) - 15) * minute
    const start = end - day
    const next = await firstUnchecked(start)
    const gapEnd = Math.min(next + day, start)
    const signal = AbortSignal.timeout(30_000)
    // Keep checking recent settlements while working through at most one
    // older day per run. Never jump past an incomplete window.
    const [current, older] = await Promise.all([
      inspectWindow(start, end, signal),
      next < start ? inspectWindow(next, gapEnd, signal) : true,
    ])
    const through = current && gapEnd === start ? end : gapEnd
    // Compare and advance in one statement. A failed rolling window may
    // leave gapEnd behind next, and a faster worker may already have advanced.
    const complete = older && current
    await write(sql`/* advanceProcessorCoverage */
      WITH advanced AS (
        UPDATE processor_report_checkpoints SET next_start_at=${new Date(through)}
        WHERE provider='braintree_sandbox' AND ${older} AND next_start_at=${new Date(next)}
          AND next_start_at<${new Date(through)}
      )
      INSERT INTO processor_report_statuses AS s(checkpoint_provider,last_attempt_at,last_checked_at,is_complete)
      VALUES ('braintree_sandbox',${attempted},CASE WHEN ${complete} THEN ${attempted}::timestamptz END,${complete})
      ON CONFLICT (checkpoint_provider) DO UPDATE SET
        is_complete=CASE WHEN s.last_attempt_at<=excluded.last_attempt_at
          THEN excluded.is_complete ELSE s.is_complete END,
        last_attempt_at=greatest(s.last_attempt_at,excluded.last_attempt_at),
        last_checked_at=greatest(s.last_checked_at,excluded.last_checked_at)
    `)
  } catch {
    console.error('Processor report unavailable')
  }
  return null
}
