import { page, pageSize } from './pagination.mts'

function amounts() {
  return { pledges: 0, settledPledges: 0, pledged: 0n, settled: 0n }
}

type Amounts = ReturnType<typeof amounts>
type Beneficiary = Amounts & { id: string; name: string }
type Pledge = {
  charity: string | null
  recipient: string | null
  month: string | null
  pledged: string | null
  settled: string | null
}

function serialize({ pledges, settledPledges, pledged, settled }: Amounts) {
  return { pledges, settledPledges, pledgedCents: String(pledged), settledCents: String(settled) }
}

function add(bucket: Amounts, pledged: bigint, settled: string | null) {
  bucket.pledges++
  bucket.pledged += pledged
  if (settled !== null) {
    bucket.settledPledges++
    bucket.settled += BigInt(settled)
  }
}

export function creatorBreakdown(cursor?: string) {
  const all = amounts()
  const now = new Date()
  const months = new Map<string, Amounts>()
  for (let i = 0; i < 12; i++) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))
    months.set(date.toISOString().slice(0, 7), amounts())
  }

  // Keep the largest pageSize + 1 IDs below the cursor. Once evicted, an ID
  // can never re-enter the page, even if later batches contain more pledges.
  const charities = new Map<string, Beneficiary>()
  function recipient(id: string, name: string) {
    if (cursor && id >= cursor) return undefined
    const existing = charities.get(id)
    if (existing) return existing
    if (charities.size > pageSize) {
      const [smallest] = Array.from(charities.keys()).toSorted()
      if (id < smallest) return undefined
      charities.delete(smallest)
    }
    const bucket = { id, name, ...amounts() }
    charities.set(id, bucket)
    return bucket
  }

  return {
    record(row: Pledge) {
      if (!row.charity || !row.pledged || !row.month || !row.recipient) return
      const pledged = BigInt(row.pledged)
      add(all, pledged, row.settled)
      const month = months.get(row.month)
      if (month) add(month, pledged, row.settled)
      const charity = recipient(row.charity, row.recipient)
      if (charity) add(charity, pledged, row.settled)
    },
    results() {
      const { items, nextCursor } = page(
        Array.from(charities.values()).toSorted((a, b) => (a.id < b.id ? 1 : -1)),
      )
      return {
        ...serialize(all),
        months: all.pledges
          ? Array.from(months, ([month, values]) => ({ month, ...serialize(values) }))
          : [],
        charities: Array.from(items, values => ({
          id: values.id,
          name: values.name,
          ...serialize(values),
        })),
        nextCharityCursor: nextCursor,
      }
    },
  }
}
