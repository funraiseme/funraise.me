export type Locale = 'en' | 'es'
export type Query = {
  q?: string
  sort?: string
  category?: string
  charity?: string
  month?: string
  history?: string
  petition?: string
  id?: string
  lang?: string
  type?: string
  view?: string
  following?: string
  cursor?: string
  activity?: string
  topic?: string
}
export type SearchPage = { searchParams: Promise<Query> }
export type EntityPage = SearchPage & { params: Promise<{ id: string }> }

export function language(query: Query): Locale {
  return query.lang === 'es' ? 'es' : 'en'
}

export function href(path: string, locale: Locale, query: Query = {}) {
  const params = new URLSearchParams()
  if (locale === 'es' && path !== '/') params.set('lang', locale)
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === 'string' && value && key !== 'lang') params.set(key, value)
  }
  const base = path === '/' && locale === 'es' ? '/es' : path
  return params.size ? `${base}?${params}` : base
}

export { words } from './labels'
