import type { Readable } from 'node:stream'

const searchLimit = 50_000

function hasCount(value: object): value is { length: () => unknown } {
  return 'length' in value && typeof value.length === 'function'
}

// Braintree first returns IDs and then streams transaction details. Matching
// the row count alone cannot detect a page that substituted a different sale.
export function expectedTransactions(stream: Readable) {
  const result = 'searchResponse' in stream ? stream.searchResponse : null
  if (!result || typeof result !== 'object' || !hasCount(result))
    throw new Error('Missing transaction count')
  const count = result.length()
  // A saturated search is discarded before fetching or buffering any IDs.
  if (count === searchLimit) return null
  if (
    !('ids' in result) ||
    !Array.isArray(result.ids) ||
    result.ids.length > searchLimit ||
    count !== result.ids.length
  )
    throw new Error('Invalid transaction search result')
  const expected = new Set<string>()
  for (const id of result.ids) {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/u.test(id) || expected.has(id))
      throw new Error('Invalid transaction search ID')
    expected.add(id)
  }
  return expected
}
