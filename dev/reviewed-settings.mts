import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

// Mapping order and comments are cosmetic. Array order matters, especially for repeated rules.
export function fingerprint(settings: unknown) {
  const canonical = JSON.stringify(settings, (_key, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(
      Object.entries(value).toSorted(([left], [right]) =>
        left < right ? -1 : left > right ? 1 : 0,
      ),
    )
  })
  return createHash('sha256').update(canonical).digest('base64url')
}

export type Review = {
  reason: string
  rules: Record<string, [string, string]>
}

export function verifyReviews(
  reviews: Review[],
  required: Set<string>,
  local: Map<string, unknown>,
  upstream?: Map<string, unknown>,
) {
  const remaining = new Set(required)
  const changes: string[] = []
  for (const { reason, rules } of reviews) {
    assert(reason.trim() && Object.keys(rules).length, 'Document each option review')
    for (const [id, pair] of Object.entries(rules)) {
      assert(remaining.delete(id), `Unknown or repeated review: ${id}`)
      assert(
        Array.isArray(pair) && pair.length === 2 && pair.every(item => /^[\w-]{43}$/u.test(item)),
        `Invalid review for ${id}`,
      )
      const [here, there] = pair
      const current = fingerprint(local.get(id))
      if (here !== current) changes.push(`${id} local: ${current}`)
      if (upstream) {
        const reference = fingerprint(upstream.get(id))
        if (there !== reference) changes.push(`${id} upstream: ${reference}`)
      }
    }
  }
  assert(!remaining.size, `Missing option reviews: ${[...remaining].join(', ')}`)
  assert(
    !changes.length,
    `Review changed declarations before updating the inventory:\n${changes.join('\n')}`,
  )
}
