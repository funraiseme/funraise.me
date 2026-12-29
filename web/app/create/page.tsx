import { pageMetadata } from '../discovery-metadata'
import Link from 'next/link'
import { currentUser } from '../../lib/api/server/account'
import { readTopic, topics } from '../../lib/api/server/social'
import { AccessPage } from '../components/access'
import { words, language, href, type SearchPage } from '../words'
import { Composer } from './composer'

export const dynamic = 'force-dynamic'
export const generateMetadata = pageMetadata('create')

export default async function Page({ searchParams }: SearchPage) {
  const [query, user] = await Promise.all([searchParams, currentUser()])
  const locale = language(query)
  const text = words[locale]
  if (!user)
    return (
      <AccessPage
        locale={locale}
        page='create'
      />
    )
  const [subjects, charities, selected] = await Promise.all([
    topics(),
    topics('charity', undefined, true),
    query.topic ? readTopic(query.topic) : null,
  ])
  const type = query.type === 'review' || query.type === 'discussion' ? query.type : 'petition'
  return (
    <div
      className='stack narrow'
      lang={locale}
    >
      <h1 className='page-title'>{text.create}</h1>
      <p className='muted'>
        {text.topicHelp}{' '}
        <Link
          prefetch={false}
          data-pw='suggest-link'
          href={href('/topics', locale)}
        >
          {text.newTopic} →
        </Link>
      </p>
      <Composer
        locale={locale}
        initialType={type}
        selected={selected}
        subjects={subjects}
        charities={charities}
      />
    </div>
  )
}
