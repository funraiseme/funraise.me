import { feedMetadata } from './discovery-metadata'
import { Feed } from './feed'
import { language, type SearchPage } from './words'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ searchParams }: SearchPage) {
  const query = await searchParams
  return feedMetadata(language(query), query)
}

export default async function Page({ searchParams }: SearchPage) {
  const query = await searchParams
  return (
    <Feed
      query={query}
      locale={language(query)}
    />
  )
}
