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

export function feedTitle(locale: Locale, query: Query) {
  const text = copy[locale]
  if (query.view === 'pledges') return words[locale].pledges
  return query.view === 'discussions' ? text.discussions : text.petitions
}

export function More({ path, locale, query, cursor }: { path: string; locale: Locale; query: Query; cursor: string | null }) {
  if (!cursor) return null
  return <Link className="button quiet paginate" data-pw="next-page" href={href(path, locale, { ...query, cursor })}>{words[locale].next} →</Link>
}

export function SignIn({ locale }: { locale: Locale }) {
  return <Link className="button" data-pw="sign-in" href={href('/account', locale)}>{words[locale].signedOut}</Link>
}

async function Pledges({ locale, query }: FeedProps) {
  const text = words[locale]
  const { pledges, nextCursor } = await followedPledges(query.cursor)
  return (
    <div className="stack">
      {pledges.length === 0 && <p>{text.empty}</p>}
      {pledges.map(item => (
        <article className="panel" key={`${item.authorId}:${item.petitionId}:${item.charityId}`}>
          <span>{item.authorName} {text.pledged} <b>{item.charityName}</b></span>
          <h2><Link data-pw="pledged-petition" href={href(`/posts/${item.petitionId}`, locale)}>{item.title}</Link></h2>
        </article>
      ))}
      <More path="/" locale={locale} query={query} cursor={nextCursor} />
    </div>
  )
}

type TabProps = FeedProps & { path: string; following: boolean; activity: boolean; type: PostType; signedIn: boolean }

function Tabs({ locale, query, topic, path, following, activity, type, signedIn }: TabProps) {
  const labels = words[locale]
  const text = copy[locale]
  const filters = { following: following ? 'true' : undefined }
  return (
    <>
      <nav className="tabs">
        <Link href={href(path, locale, filters)} data-pw="petitions" aria-current={!activity && type === 'petition' ? 'page' : undefined}>{text.petitions}</Link>
        <Link href={href(path, locale, { view: 'discussions', ...filters })} data-pw="discussions" aria-current={type === 'discussion' ? 'page' : undefined}>{text.discussions}</Link>
        {topic?.reviewable && <Link href={href(path, locale, { view: 'reviews' })} data-pw="reviews" aria-current={type === 'review' ? 'page' : undefined}>{labels.reviews}</Link>}
        {!topic && signedIn && <Link href={href('/', locale, { view: 'pledges' })} data-pw="pledges" aria-current={activity ? 'page' : undefined}>{labels.pledges}</Link>}
      </nav>
      {!topic && signedIn && (
        <div className="row filter">
          {!activity && <>
            <Link className={following ? 'quiet compact' : 'button compact'} data-pw="everyone" href={href('/', locale, { view: query.view })}>{labels.all}</Link>
            <Link className={following ? 'button compact' : 'quiet compact'} data-pw="following" href={href('/', locale, { view: query.view, following: 'true' })}>{labels.following}</Link>
          </>}
          <Link data-pw="discover" href={href('/people', locale)}>{labels.discover} →</Link>
        </div>
      )}
    </>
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
  const page = restricted || activity ? null : await posts(type, following, topic?.id, query.cursor)
  return (
    <div lang={locale} className="feed">
      {!topic && <div className="hero"><h1>{text.title}</h1><p className="intro">{text.intro}</p></div>}
      <Tabs locale={locale} query={query} topic={topic} signedIn={Boolean(viewer.user)}
        path={path} activity={activity} following={following} type={type} />
      {restricted && <SignIn locale={locale} />}
      {!restricted && activity && <Pledges locale={locale} query={query} />}
      {page && (
        <>
          {page.posts.length === 0 && <p className="panel">{labels.empty}</p>}
          <section className={type === 'petition' ? 'grid' : 'stack'} aria-label={labels[type]}>
            {page.posts.map(post => <PostCard key={post.id} post={post} viewer={viewer} locale={locale} />)}
          </section>
          <More path={path} locale={locale} query={query} cursor={page.nextCursor} />
          {type === 'petition' && <p className="note">{viewer.preview ? text.note : labels.note}</p>}
        </>
      )}
    </div>
  )
}
