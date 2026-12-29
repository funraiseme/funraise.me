import { Megaphone, MessagesSquare } from 'lucide-react'
import Link from 'next/link'
import type { PostType, Topic } from '../lib/api/server/social'
import { copy } from './copy'
import { href, words, type Query, type Locale } from './words'

type TabProps = {
  query: Query
  locale: Locale
  topic?: Topic
  path: string
  following: boolean
  activity: boolean
  type: PostType
  signedIn: boolean
}

export function Tabs({
  locale,
  query,
  topic,
  path,
  following,
  activity,
  type,
  signedIn,
}: TabProps) {
  const labels = words[locale]
  const text = copy[locale]
  const filters = { following: following ? 'true' : undefined }
  return (
    <>
      <nav
        aria-label={locale === 'es' ? 'Publicaciones' : 'Feeds'}
        className='tabs'
      >
        <Link
          prefetch={false}
          href={href(path, locale, filters)}
          data-pw='petitions'
          aria-current={!activity && type === 'petition' ? 'page' : undefined}
        >
          <Megaphone
            size={16}
            aria-hidden='true'
          />{' '}
          {text.petitions}
        </Link>
        <Link
          prefetch={false}
          href={href(path, locale, { view: 'discussions', ...filters })}
          data-pw='discussions'
          aria-current={type === 'discussion' ? 'page' : undefined}
        >
          <MessagesSquare
            aria-hidden='true'
            size={16}
          />{' '}
          {text.discussions}
        </Link>
        {topic?.reviewable && (
          <Link
            prefetch={false}
            href={href(path, locale, { view: 'reviews' })}
            data-pw='reviews'
            aria-current={type === 'review' ? 'page' : undefined}
          >
            {labels.reviews}
          </Link>
        )}
        {!topic && signedIn && (
          <Link
            prefetch={false}
            href={href('/', locale, { view: 'pledges' })}
            data-pw='pledges'
            aria-current={activity ? 'page' : undefined}
          >
            {labels.pledges}
          </Link>
        )}
      </nav>
      {!topic && signedIn && (
        <div className='row filter'>
          {!activity && (
            <>
              <Link
                prefetch={false}
                className={following ? 'quiet compact' : 'button compact'}
                data-pw='everyone'
                aria-current={!following ? 'page' : undefined}
                href={href('/', locale, { view: query.view })}
              >
                {labels.all}
              </Link>
              <Link
                prefetch={false}
                className={following ? 'button compact' : 'quiet compact'}
                data-pw='following'
                aria-current={following ? 'page' : undefined}
                href={href('/', locale, { view: query.view, following: 'true' })}
              >
                {labels.following}
              </Link>
            </>
          )}
          <Link
            prefetch={false}
            data-pw='discover'
            href={href('/people', locale)}
          >
            {labels.discover} →
          </Link>
        </div>
      )}
    </>
  )
}
