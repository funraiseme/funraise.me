import { Card, CardContent } from '../components/ui/card'
import { postCopy } from './post-copy'
import Link from 'next/link'
import { PostImage } from './components/post-image'
import type { Post } from '../lib/api/server/social'
import type { accountState } from '../lib/api/server/account'
import { copy } from './copy'
import { Landscape } from './landscape'
import { PledgeForm } from './pledge-form'
import { canPledge } from './pledge-eligibility'
import { Follow, Report } from './social-actions'
import { href, words, type Locale } from './words'

type Viewer = Awaited<ReturnType<typeof accountState>>
type Props = { post: Post; viewer: Viewer; locale: Locale; detail?: boolean }

export function PostCard({ post, viewer, locale, detail = false }: Props) {
  const text = words[locale]
  const { user, preview } = viewer
  const { title, body, scene } = postCopy(post, locale, preview)
  return (
    <Card
      className='post'
      aria-label={title}
    >
      {(detail || post.hasImage) && (
        <PostImage
          postId={post.id}
          hasImage={post.hasImage}
          canEdit={detail && (user?.role === 'admin' || user?.id === post.authorId)}
          locale={locale}
        />
      )}
      {!post.hasImage && scene && <Landscape coast={scene === 'coast'} />}
      <CardContent className='content'>
        <div className='row byline'>
          <Link
            prefetch={false}
            data-pw='post-topic'
            className='eyebrow'
            href={href(`/topics/${post.topicId}`, locale)}
          >
            {post.topicName}
          </Link>
          {post.authorId ? (
            <Link
              prefetch={false}
              data-pw='post-author'
              href={href(`/people/${post.authorId}`, locale)}
            >
              {post.authorName}
            </Link>
          ) : (
            <span>{post.authorName}</span>
          )}
          {user && post.authorId && user.id !== post.authorId && (
            <Follow
              id={post.authorId}
              following={post.following}
              locale={locale}
            />
          )}
        </div>
        {detail ? (
          <h1 className='post-title'>{title}</h1>
        ) : (
          <h2>
            <Link
              prefetch={false}
              data-pw='post-title'
              href={href(`/posts/${post.id}`, locale)}
            >
              {title}
            </Link>
          </h2>
        )}
        {post.rating !== null && <b className='rating'>{post.rating} / 5</b>}
        {post.type === 'petition' ? (
          <>
            {user?.cardReminder &&
              !post.expired &&
              !post.completed &&
              post.charities.some(canPledge) && (
                <p>
                  {locale === 'es'
                    ? 'Tu tarjeta predeterminada está por vencer o ya venció.'
                    : 'Your default card is expiring or has expired.'}{' '}
                  <Link
                    data-pw='review-pledge-card'
                    prefetch={false}
                    href={href('/account', locale, { petition: post.id })}
                  >
                    {locale === 'es' ? 'Revisar tarjeta' : 'Review card'} →
                  </Link>
                </p>
              )}
            <PledgeForm
              id={post.id}
              locale={locale}
              petition={post}
              preview={preview}
              guest={!user}
              needsCard={user ? !user.cardId : !preview}
            />
            <details open={detail}>
              <summary data-pw='proof-details'>{copy[locale].details}</summary>
              <p className='prose'>{body}</p>
            </details>
          </>
        ) : (
          <p className='prose'>{body}</p>
        )}
        {post.type === 'petition' && (
          <Link
            prefetch={false}
            data-pw='post-ledger'
            className='more'
            href={href('/accounting', locale, { id: post.id })}
          >
            {text.ledger} →
          </Link>
        )}
        {!detail && (
          <Link
            prefetch={false}
            className='more'
            data-pw='read-post'
            href={href(`/posts/${post.id}`, locale)}
          >
            {text.view} →
          </Link>
        )}
        {detail && user && (
          <Report
            locale={locale}
            postId={post.id}
          />
        )}
      </CardContent>
    </Card>
  )
}
