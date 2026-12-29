import Link from 'next/link'
import { pageMetadata } from '../discovery-metadata'
import { currentUser } from '../../lib/api/server/account'
import { people } from '../../lib/api/server/social'
import { SignIn } from '../components/access'
import { More } from '../feed'
import { Follow } from '../social-actions'
import { href, words, language, type SearchPage } from '../words'

export const dynamic = 'force-dynamic'
export const generateMetadata = pageMetadata('discover')

export default async function Page({ searchParams }: SearchPage) {
  const [query, user] = await Promise.all([searchParams, currentUser()])
  const locale = language(query)
  const text = words[locale]
  const page = user ? await people(query.cursor) : null
  return (
    <div
      className='stack narrow'
      lang={locale}
    >
      <h1 className='page-title'>{text.discover}</h1>
      {!page && <SignIn locale={locale} />}
      <ul className='stack directory'>
        {page?.users.map(person =>
          person.id === user?.id ? null : (
            <li
              className='panel row between'
              key={person.id}
            >
              <Link
                prefetch={false}
                data-pw='person-profile'
                href={href(`/people/${person.id}`, locale)}
              >
                <b>{person.name}</b>
              </Link>
              <Follow
                id={person.id}
                following={person.following}
                locale={locale}
              />
            </li>
          ),
        )}
      </ul>
      {page && (
        <More
          path='/people'
          locale={locale}
          query={query}
          cursor={page.nextCursor}
        />
      )}
    </div>
  )
}
