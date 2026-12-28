import { feedTitle } from '../post-copy'
import { Feed } from '../feed'
import type { SearchPage } from '../words'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ searchParams }: SearchPage) {
  return { title: `${feedTitle('es', await searchParams)} · funraise.me` }
}

export default async function Page({ searchParams }: SearchPage) {
  return (
    <Feed
      query={await searchParams}
      locale='es'
    />
  )
}
