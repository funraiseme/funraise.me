import Link from 'next/link'
import { TextButton } from '../../components/text-button'
import { discover, type Kind } from '../../lib/api/server/discovery'
import { accountState } from '../../lib/api/server/account'
import { More } from '../feed'
import { postCopy } from '../post-copy'
import { copy } from '../copy'
import { href, language, words, type SearchPage } from '../words'

export const dynamic = 'force-dynamic'
const categories: Kind[] = ['petition', 'discussion', 'charity', 'topic']

export async function generateMetadata({ searchParams }: SearchPage) {
  return {
    title: language(await searchParams) === 'es' ? 'Buscar · funraise.me' : 'Search · funraise.me',
  }
}

export default async function Search({ searchParams }: SearchPage) {
  const query = await searchParams
  const locale = language(query)
  const es = locale === 'es'
  const text = words[locale]
  const labels = {
    petition: copy[locale].petitions,
    discussion: copy[locale].discussions,
    topic: text.topics,
    charity: es ? 'Organizaciones verificadas' : 'Verified charities',
  }
  const kind = categories.find(entry => entry === query.type) ?? 'petition'
  const q = typeof query.q === 'string' ? query.q.trim() : ''
  const cursor =
    typeof query.cursor === 'string' &&
    /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu.test(query.cursor)
      ? query.cursor
      : undefined
  const valid = q.length <= 100 && !q.includes('\0')
  const [results, { preview }] = await Promise.all([
    valid ? discover(kind, q || undefined, cursor) : null,
    accountState(),
  ])
  const posts = kind === 'petition' || kind === 'discussion'
  return (
    <div
      className='stack narrow'
      lang={locale}
    >
      <h1 className='page-title'>{es ? 'Buscar' : 'Search'}</h1>
      <search>
        <form
          method='get'
          action='/search'
          className='panel stack'
          key={JSON.stringify([kind, q])}
        >
          {es && (
            <input
              type='hidden'
              name='lang'
              value='es'
            />
          )}
          <label>
            {es ? 'Palabras clave' : 'Keywords'}
            <input
              data-pw='search-query'
              name='q'
              type='search'
              defaultValue={valid ? q : ''}
              maxLength={100}
            />
          </label>
          <label>
            {es ? 'Buscar en' : 'Search in'}
            <select
              name='type'
              defaultValue={kind}
              data-pw='search-kind'
            >
              {categories.map(value => (
                <option
                  key={value}
                  value={value}
                >
                  {labels[value]}
                </option>
              ))}
            </select>
          </label>
          <TextButton
            label={es ? 'Buscar' : 'Search'}
            data-pw='run-search'
          />
        </form>
      </search>
      <h2>{labels[kind]}</h2>
      {!valid && <p role='alert'>{text.invalid}</p>}
      {results?.items.length === 0 && (
        <output>
          {es
            ? 'Sin resultados. Prueba con otras palabras.'
            : 'No matches. Try different keywords.'}
        </output>
      )}
      {results?.items.map(hit => {
        const { title, body } = postCopy({ ...hit, body: hit.summary }, locale, preview && posts)
        return (
          <Link
            prefetch={false}
            key={hit.id}
            className='stack panel'
            data-pw='search-result'
            href={href(`/${posts ? 'posts' : 'topics'}/${hit.id}`, locale)}
          >
            <span className='eyebrow'>
              {hit.type === 'charity' ? text.verified : text[hit.type]}
            </span>
            <b>{title}</b>
            {body && <span>{body}</span>}
          </Link>
        )
      })}
      <More
        path='/search'
        locale={locale}
        query={{ q, type: kind }}
        cursor={results?.nextCursor ?? null}
      />
    </div>
  )
}
