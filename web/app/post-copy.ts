import type { Post } from '../lib/api/server/social'
import { copy } from './copy'
import { words, type Locale, type Query } from './words'

export function postCopy(
  post: Pick<Post, 'id' | 'title' | 'body'>,
  locale: Locale,
  preview: boolean,
) {
  const text = copy[locale]
  if (preview) {
    switch (post.id) {
      case '019d1100-0000-7000-8000-000000000005':
        return { title: text.repair, body: text.proofRepair, scene: 'repair' }
      case '019d1100-0000-7000-8000-000000000006':
        return { title: text.coast, body: text.proofCoast, scene: 'coast' }
      case '019d1100-0000-7000-8000-000000000007':
        return { title: text.question, body: text.reply, scene: null }
    }
  }
  return { title: post.title, body: post.body, scene: null }
}

export function feedTitle(locale: Locale, query: Query) {
  const text = copy[locale]
  if (query.view === 'pledges') return words[locale].pledges
  return query.view === 'discussions' ? text.discussions : text.petitions
}
