import { CharityImpact } from '../impact'
import { StructuredPage } from '../../structured-page'
import { entityMetadata } from '../../discovery-metadata'
import Link from 'next/link'
import { currentUser } from '../../../lib/api/server/account'
import { readTopic } from '../../../lib/api/server/social'
import { Charity } from '../charity'
import { Feed } from '../../feed'
import { words, language, href, type EntityPage } from '../../words'

export const dynamic = 'force-dynamic'

export function generateMetadata(props: EntityPage) {
  return entityMetadata('topic', props)
}

export default async function Page({ params, searchParams }: EntityPage) {
  const { id } = await params
  const [topic, query, user] = await Promise.all([readTopic(id), searchParams, currentUser()])
  const locale = language(query)
  const text = words[locale]
  return (
    <div
      className='topic'
      lang={locale}
    >
      <StructuredPage
        id={id}
        kind='topic'
        locale={locale}
      />
      <p className='eyebrow'>
        {text[topic.type]} {topic.publicFigure && text.publicFigure}
      </p>
      <h1 className='page-title'>{topic.name}</h1>
      {topic.application && (
        <Charity
          id={id}
          locale={locale}
          signedIn={!!user}
          verified={topic.verified}
          application={topic.application}
        />
      )}
      {topic.type === 'charity' && (
        <CharityImpact
          id={id}
          locale={locale}
          reviewable={topic.reviewable}
        />
      )}
      {!topic.reviewable && <p>{text.disabled}</p>}
      {user && (
        <div className='row'>
          <Link
            prefetch={false}
            className='button'
            href={href('/create', locale, { topic: id })}
            data-pw='create-on-topic'
          >
            {text.create}
          </Link>
          {topic.reviewable && (
            <Link
              prefetch={false}
              className='quiet'
              href={href('/create', locale, { topic: id, type: 'review' })}
              data-pw='review-on-topic'
            >
              {text.rate}
            </Link>
          )}
        </div>
      )}
      <Feed
        locale={locale}
        query={query}
        topic={topic}
      />
    </div>
  )
}
