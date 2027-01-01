import { CreatorSummary } from './creator-summary'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { accountState } from '../../../lib/api/server/account'
import { memberActivity } from '../../../lib/api/server/discovery'
import { copy } from '../../copy'
import { More } from '../../feed'
import { Follow } from '../../social-actions'
import { postCopy } from '../../post-copy'
import { href, language, words, type EntityPage } from '../../words'

export const dynamic = 'force-dynamic'

async function details({ params, searchParams }: EntityPage) {
  const [{ id }, query] = await Promise.all([params, searchParams])
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu.test(id)) notFound()
  const view = query.view === 'discussion' || query.view === 'replies' ? query.view : 'petition'
  const activity = await memberActivity(id, view, query.cursor, query.charity)
  return {
    view,
    cursor: query.cursor,
    charity: query.charity,
    locale: language(query),
    ...activity,
  }
}

export async function generateMetadata(props: EntityPage) {
  const { profile } = await details(props)
  return { title: `${profile.name} · funraise.me`, robots: { index: false } }
}

export default async function Member(props: EntityPage) {
  const [
    { profile, creator, view, locale, cursor, charity, items, nextCursor },
    { user, preview },
  ] = await Promise.all([details(props), accountState()])
  const labels = {
    petition: copy[locale].petitions,
    discussion: copy[locale].discussions,
    replies: words[locale].replies,
  }
  const path = `/people/${profile.id}`
  const es = locale === 'es'
  return (
    <div
      className='stack narrow'
      lang={locale}
    >
      <div className='row between'>
        <h1 className='page-title'>{profile.name}</h1>
        {user && user.id !== profile.id && (
          <Follow
            id={profile.id}
            following={profile.following}
            locale={locale}
          />
        )}
      </div>
      <nav
        className='tabs'
        aria-label={es ? 'Actividad pública' : 'Public activity'}
      >
        {Object.entries(labels).map(([type, title]) => (
          <Link
            key={type}
            prefetch={false}
            data-pw='member-tab'
            href={href(path, locale, { view: type })}
            aria-current={view === type ? 'page' : undefined}
          >
            {title}
          </Link>
        ))}
      </nav>
      {creator && creator.petitions > 0 && (
        <CreatorSummary
          path={path}
          cursor={cursor}
          charity={charity}
          results={creator}
          locale={locale}
        />
      )}
      {!items.length && (
        <output>
          {es
            ? 'Todavía no hay actividad pública en esta sección.'
            : 'No public activity in this section yet.'}
        </output>
      )}
      {items.map(item => {
        const id = item.postId ?? item.id
        const { title, body } = postCopy(
          { id, title: item.title, body: item.summary },
          locale,
          preview,
        )
        return (
          <article
            key={item.id}
            className='stack panel'
          >
            <Link
              className='stack'
              data-pw='member-contribution'
              prefetch={false}
              href={href(`/posts/${id}`, locale)}
            >
              <b>{title}</b>
              <span>{item.postId ? item.summary : body}</span>
            </Link>
            {view === 'petition' && (
              <Link
                data-pw='member-petition-report'
                prefetch={false}
                href={href('/accounting', locale, { id })}
              >
                {locale === 'es' ? 'Resultados públicos' : 'Public results'} →
              </Link>
            )}
          </article>
        )
      })}
      <More
        path={path}
        locale={locale}
        query={{ view, charity }}
        cursor={nextCursor}
      />
    </div>
  )
}
