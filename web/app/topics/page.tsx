import { pageMetadata } from '../discovery-metadata'
import Link from 'next/link'
import { currentUser } from '../../lib/api/server/account'
import { topics } from '../../lib/api/server/social'
import { SignIn } from '../components/access'
import { More } from '../feed'
import { words, language, href, type SearchPage } from '../words'
import { Suggest } from './suggest'

export const dynamic = 'force-dynamic'
export const generateMetadata = pageMetadata('topics')

export default async function Page({ searchParams }: SearchPage) {
  const query = await searchParams
  const locale = language(query)
  const text = words[locale]
  const type =
    query.type === 'person' || query.type === 'brand' || query.type === 'charity'
      ? query.type
      : undefined
  const [page, user] = await Promise.all([topics(type, query.cursor), currentUser()])
  return (
    <div
      className='stack narrow'
      lang={locale}
    >
      <h1 className='page-title'>{text.topics}</h1>
      {user ? <Suggest locale={locale} /> : <SignIn locale={locale} />}
      <nav
        aria-label={locale === 'es' ? 'Tipo de tema' : 'Topic type'}
        className='tabs'
      >
        <Link
          prefetch={false}
          href={href('/topics', locale)}
          data-pw='all-topics'
          aria-current={!type ? 'page' : undefined}
        >
          {text.allTopics}
        </Link>
        {(['person', 'brand', 'charity'] as const).map(kind => (
          <Link
            prefetch={false}
            key={kind}
            data-pw='topic-filter'
            href={href('/topics', locale, { type: kind })}
            aria-current={type === kind ? 'page' : undefined}
          >
            {text[kind]}
          </Link>
        ))}
      </nav>
      {page.topics.length === 0 && <p>{text.empty}</p>}
      {page.topics.map(topic => (
        <Link
          prefetch={false}
          className='panel row between'
          key={topic.id}
          data-pw='topic-link'
          href={href(`/topics/${topic.id}`, locale)}
        >
          <b>{topic.name}</b>
          <span className='muted'>
            {topic.type === 'charity' && topic.verified ? text.verified : text[topic.type]} →
          </span>
        </Link>
      ))}
      <More
        path='/topics'
        locale={locale}
        query={query}
        cursor={page.nextCursor}
      />
    </div>
  )
}
