import { pageMetadata } from '../discovery-metadata'
import { Updates } from './updates'
import { Preferences } from './preferences'
import { calendar } from '../dates'
import Link from 'next/link'
import { currentUser } from '../../lib/api/server/account'
import { notifications } from '../../lib/api/server/notifications'
import { AccessPage } from '../components/access'
import { More } from '../feed'
import { href, language, words, type SearchPage } from '../words'
import { Acknowledge } from './acknowledge'

export const dynamic = 'force-dynamic'
export const generateMetadata = pageMetadata('notifications')

export default async function Page({ searchParams }: SearchPage) {
  const [query, user] = await Promise.all([searchParams, currentUser()])
  const locale = language(query)
  if (!user)
    return (
      <AccessPage
        locale={locale}
        page='notifications'
      />
    )
  const es = locale === 'es'
  const { items, nextCursor, preferences, updates, nextUpdateCursor } = await notifications(
    query.cursor,
    query.activity,
  )
  const date = calendar[locale].minute
  return (
    <section
      className='narrow stack'
      lang={locale}
    >
      <h1 className='page-title'>{words[locale].notifications}</h1>
      {user.cardReminder && (
        <Link
          prefetch={false}
          href={href('/account', locale)}
          className='panel'
        >
          {es
            ? 'Comprueba el vencimiento de tu tarjeta predeterminada'
            : 'Review your expiring default card'}{' '}
          →
        </Link>
      )}
      <Preferences
        key={locale}
        es={es}
        reminders={preferences.reminders}
        expirations={preferences.expirations}
      />
      {!query.cursor && (
        <Updates
          items={updates}
          nextCursor={nextUpdateCursor}
          previous={Boolean(query.activity)}
          locale={locale}
        />
      )}
      <h2>{es ? 'Actividad social' : 'Social activity'}</h2>
      {!items.length && <p>{words[locale].empty}</p>}
      {items.map(item => (
        <article
          key={item.id}
          className='panel stack'
        >
          <p>
            <strong>{item.actorName}</strong>{' '}
            {item.postId ? (
              <>
                {es ? 'respondió a' : 'replied to'}{' '}
                <Link
                  prefetch={false}
                  data-pw='notification-post'
                  href={href(`/posts/${item.postId}`, locale)}
                >
                  {item.title}
                </Link>
              </>
            ) : es ? (
              'te sigue.'
            ) : (
              'followed you.'
            )}
          </p>
          <div className='row between'>
            <time
              className='muted'
              dateTime={item.createdAt}
            >
              {date.format(new Date(item.createdAt))} UTC
            </time>
            {item.read ? (
              <span className='muted'>{es ? 'Leída' : 'Read'}</span>
            ) : (
              <Acknowledge
                id={item.id}
                es={es}
              />
            )}
          </div>
        </article>
      ))}
      <More
        path='/notifications'
        locale={locale}
        query={query}
        cursor={nextCursor}
      />
    </section>
  )
}
