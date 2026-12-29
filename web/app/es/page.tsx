import { feedMetadata } from '../discovery-metadata'
import { Feed } from '../feed'
import type { SearchPage } from '../words'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ searchParams }: SearchPage) {
  return feedMetadata('es', await searchParams)
}

export default async function Page({ searchParams }: SearchPage) {
  return (
    <Feed
      query={await searchParams}
      locale='es'
    />
  )
}
