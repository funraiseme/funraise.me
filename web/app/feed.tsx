import { Recovery } from './components/recovery'
import { Guide, EmptyFeed } from './components/guide'
import { Tabs } from './feed-tabs'
import Link from 'next/link'
import { accountState } from '../lib/api/server/account'
import { followedPledges, posts, type PostType, type Topic } from '../lib/api/server/social'
import { copy } from './copy'
import { PostCard } from './post-card'
import { href, words, type Query, type Locale } from './words'

type FeedProps = { query: Query; locale: Locale; topic?: Topic }

function postType(view?: string): PostType {
  if (view === 'discussions') return 'discussion'
  if (view === 'reviews') return 'review'
  return 'petition'
}

export function More({
  path,
  locale,
  query,
  cursor,
}: {
  path: string
  locale: Locale
  query: Query
  cursor: string | null
}) {
  if (!cursor) return null
  return (
    <Link
      prefetch={false}
      className='button quiet paginate'
      data-pw='next-page'
      href={href(path, locale, { ...query, cursor })}
    >
      {words[locale].next} →
    </Link>
  )
}

export function SignIn({ locale }: { locale: Locale }) {
  return (
    <Link
      prefetch={false}
      className='button'
      data-pw='sign-in'
      href={href('/account', locale)}
    >
      {words[locale].signedOut}
    </Link>
  )
}

async function Pledges({ locale, query }: FeedProps) {
  const text = words[locale]
  const { pledges, nextCursor } = await followedPledges(query.cursor)
  return (
    <div className='stack'>
      {pledges.length === 0 && (
        <EmptyFeed
          locale={locale}
          following
        />
      )}
      {pledges.map(item => (
        <article
          className='panel'
          key={`${item.authorId}:${item.petitionId}:${item.charityId}`}
        >
          <span>
            {item.authorName} {text.pledged} <b>{item.charityName}</b>
          </span>
          <h2>
            <Link
              prefetch={false}
              data-pw='pledged-petition'
              href={href(`/posts/${item.petitionId}`, locale)}
            >
              {item.title}
            </Link>
          </h2>
        </article>
      ))}
      <More
        path='/'
        locale={locale}
        query={query}
        cursor={nextCursor}
      />
    </div>
  )
}

export async function Feed({ query, locale, topic }: FeedProps) {
  const viewer = await accountState()
  const text = copy[locale]
  const labels = words[locale]
  const path = topic ? `/topics/${topic.id}` : '/'
  const activity = !topic && query.view === 'pledges'
  const following = !topic && query.following === 'true'
  const type = postType(query.view === 'reviews' && !topic?.reviewable ? undefined : query.view)
  const restricted = (activity || following) && !viewer.user
  if (
    !activity &&
    query.cursor !== undefined &&
    (typeof query.cursor !== 'string' ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu.test(query.cursor))
  ) {
    return (
      <Recovery firstPage={href(path, locale, { view: query.view, following: query.following })} />
    )
  }
  const page = restricted || activity ? null : await posts(type, following, topic?.id, query.cursor)
  return (
    <div
      lang={locale}
      className='feed'
    >
      {!topic && (
        <div className='hero'>
          <h1>{text.title}</h1>
          <p className='intro'>{text.intro}</p>
          <Guide locale={locale} />
        </div>
      )}
      <Tabs
        locale={locale}
        query={query}
        topic={topic}
        signedIn={Boolean(viewer.user)}
        path={path}
        activity={activity}
        following={following}
        type={type}
      />
      {restricted && <SignIn locale={locale} />}
      {!restricted && activity && (
        <Pledges
          locale={locale}
          query={query}
        />
      )}
      {page && (
        <>
          {page.posts.length === 0 && (
            <EmptyFeed
              locale={locale}
              following={following}
            />
          )}
          <section
            className={type === 'petition' ? 'grid' : 'stack'}
            aria-label={labels[type]}
          >
            {page.posts.map(post => (
              <PostCard
                key={post.id}
                post={post}
                viewer={viewer}
                locale={locale}
              />
            ))}
          </section>
          <More
            path={path}
            locale={locale}
            query={query}
            cursor={page.nextCursor}
          />
          {type === 'petition' && (
            <p className='note'>{viewer.preview ? text.note : labels.note}</p>
          )}
        </>
      )}
    </div>
  )
}
