import { Progress } from '../progress'
import { StructuredPage } from '../../structured-page'
import { entityMetadata } from '../../discovery-metadata'
import { Fulfillment } from '../../components/fulfillment'
import { accountState } from '../../../lib/api/server/account'
import { readPost } from '../../../lib/api/server/social'
import { SignIn } from '../../components/access'
import { More } from '../../feed'
import { PostCard } from '../../post-card'
import { Follow, ReplyForm, Report } from '../../social-actions'
import { words, language, type EntityPage } from '../../words'

export const dynamic = 'force-dynamic'

export function generateMetadata(props: EntityPage) {
  return entityMetadata('post', props)
}

export default async function Page({ params, searchParams }: EntityPage) {
  const [{ id }, query, viewer] = await Promise.all([params, searchParams, accountState()])
  const { post, replies, nextCursor } = await readPost(id, query.cursor)
  const locale = language(query)
  const text = words[locale]
  return (
    <div
      className='stack narrow'
      lang={locale}
    >
      <StructuredPage
        id={id}
        kind='post'
        locale={locale}
      />
      <PostCard
        post={post}
        viewer={viewer}
        locale={locale}
        detail
      />
      {post.type === 'petition' && (
        <Progress
          post={post}
          locale={locale}
        />
      )}
      {viewer.user && post.type === 'petition' && (
        <Fulfillment
          id={post.id}
          expired={post.expired}
          es={locale === 'es'}
          cursor={query.history}
        />
      )}
      <h2>{text.replies}</h2>
      {viewer.user ? (
        <ReplyForm
          locale={locale}
          postId={id}
        />
      ) : (
        <SignIn locale={locale} />
      )}
      {replies.map(reply => (
        <article
          key={reply.id}
          className='panel'
        >
          <div className='row'>
            <b>{reply.authorName}</b>
            {viewer.user && reply.authorId && viewer.user.id !== reply.authorId && (
              <Follow
                locale={locale}
                id={reply.authorId}
                following={reply.following}
              />
            )}
          </div>
          <p className='prose'>{reply.body}</p>
          {viewer.user && (
            <Report
              locale={locale}
              postId={id}
              replyId={reply.id}
            />
          )}
        </article>
      ))}
      <More
        path={`/posts/${id}`}
        locale={locale}
        query={query}
        cursor={nextCursor}
      />
    </div>
  )
}
