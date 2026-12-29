import type { MetadataRoute } from 'next'
import { discover } from '../lib/api/server/discovery'
import { locationFor } from './discovery-metadata'

export const dynamic = 'force-dynamic'

// Bound each rebuild to the newest discovery page per kind. Feed and topic
// navigation provide links to earlier entries. Never emit personalized URLs.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const pages = await Promise.all([
    discover('petition'),
    discover('discussion'),
    discover('topic'),
    discover('charity'),
  ])
  const paths = new Set(['/'])
  for (const { items } of pages) {
    for (const item of items) {
      const posts = item.type === 'petition' || item.type === 'discussion'
      paths.add(`/${posts ? 'posts' : 'topics'}/${item.id}`)
    }
  }
  return Array.from(paths).flatMap(path => {
    const languages = { en: locationFor(path, 'en'), es: locationFor(path, 'es') }
    return Object.values(languages).map(url => ({ url, alternates: { languages } }))
  })
}
