import type { Post } from '../lib/api/server/social'

export function canPledge(charity: Post['charities'][number]) {
  return charity.verified && charity.ownCents === null
}
