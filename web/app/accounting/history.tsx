import Link from 'next/link'
import { statementHistory } from '../../lib/api/server/statement-history'
import { calendar } from '../dates'
import { More } from '../feed'
import { href, language, type Query } from '../words'
import { labels } from './labels'

export async function History({ query }: { query: Query }) {
  const id = query.id ?? ''
  const locale = language(query)
  const { items, nextCursor, hasNextPage } = await statementHistory(id, query.cursor)
  const es = locale === 'es'
  const date = calendar[locale].minute
  const outcomes = es
    ? ['Extracto registrado', 'Coincidencia', 'Discrepancia']
    : ['Statement registered', 'Matched', 'Discrepancy']
  return (
    <div
      className='stack narrow'
      lang={locale}
    >
      <Link
        prefetch={false}
        href={href('/accounting', locale, { id })}
      >
        ← {labels[locale].detail}
      </Link>
      <h1 className='page-title'>{labels[locale].history}</h1>
      <p>
        {es
          ? 'Mostramos cada extracto registrado y los cambios de resultado, del más reciente al más antiguo. Una coincidencia solo se aplica a la comparación indicada.'
          : 'Each statement registration and change in comparison result appears here, newest first. A match applies only to the comparison shown.'}
      </p>
      {items.length === 0 && !hasNextPage && (
        <p>{es ? 'No hay registros en esta página.' : 'No records on this page.'}</p>
      )}
      {items.map(item => (
        <article
          key={item.id}
          className='panel stack'
        >
          <h2>{outcomes[item.mismatch === null ? 0 : item.mismatch ? 2 : 1]}</h2>
          <p>
            {es ? 'Fecha de registro' : 'Recorded'} ·{' '}
            <time dateTime={item.recordedAt}>{date.format(new Date(item.recordedAt))} UTC</time>
          </p>
          <p>
            {es ? 'Extracto al' : 'Statement as of'} ·{' '}
            <time dateTime={item.sourceAt}>{date.format(new Date(item.sourceAt))} UTC</time>
          </p>
        </article>
      ))}
      {hasNextPage && (
        <More
          path='/accounting'
          locale={locale}
          query={{ id, view: 'history' }}
          cursor={nextCursor}
        />
      )}
    </div>
  )
}
