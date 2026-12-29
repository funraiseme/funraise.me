import type { Metadata } from 'next'
import { discover } from '../lib/api/server/discovery'
import { accountState } from '../lib/api/server/account'
import {
  href,
  language,
  words,
  type Locale,
  type Query,
  type SearchPage,
  type EntityPage,
} from './words'
import { feedTitle, postCopy } from './post-copy'

export function locationFor(path: string, locale: Locale, query: Query = {}) {
  return new URL(href(path, locale, query), process.env.WEB_ORIGIN ?? 'http://127.0.0.1:3100').href
}

function publicMetadata(
  path: string,
  locale: Locale,
  title: string,
  description: string,
  query: Query = {},
  image?: string,
): Metadata {
  const canonical = locationFor(path, locale, query)
  const images = [image ?? '/opengraph-image']
  return {
    title: `${title} · funraise.me`,
    description,
    alternates: {
      canonical,
      languages: { en: locationFor(path, 'en', query), es: locationFor(path, 'es', query) },
    },
    robots: { index: true, follow: true },
    openGraph: {
      title,
      description,
      siteName: 'funraise.me',
      type: path.startsWith('/posts/') ? 'article' : 'website',
      url: canonical,
      locale: locale === 'es' ? 'es_US' : 'en_US',
      images,
    },
    twitter: { card: 'summary_large_image', title, description, images },
  }
}

export function feedMetadata(locale: Locale, query: Query): Metadata {
  const title = feedTitle(locale, query)
  if (query.following || query.cursor || (query.view && query.view !== 'discussions'))
    return { title: `${title} · funraise.me` }
  const description =
    locale === 'es'
      ? 'Descubre peticiones, conversa sobre el cambio y elige una organización para apoyar.'
      : 'Discover petitions, discuss change and choose a charity to support.'
  return publicMetadata('/', locale, title, description, { view: query.view })
}

export async function entityMetadata(
  kind: 'post' | 'topic',
  { params, searchParams }: EntityPage,
): Promise<Metadata> {
  const [{ id }, query] = await Promise.all([params, searchParams])
  const locale = language(query)
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu.test(id)) return {}
  const data = await publicPreview(kind, id, locale)
  if (!data) return {}
  const { hit, title, body } = data
  const path = `/${kind}s/${hit.id}`
  const description =
    body ||
    (locale === 'es'
      ? `${words.es[hit.type]} · Peticiones y debates sobre ${title}.`
      : `${words.en[hit.type]} · Petitions and discussions about ${title}.`)
  return publicMetadata(
    path,
    locale,
    title,
    description,
    {},
    hit.hasImage ? `/api/v1/posts/${hit.id}/image` : undefined,
  )
}

export async function publicPreview(kind: 'post' | 'topic', id: string, locale: Locale) {
  const [page, { preview }] = await Promise.all([
    discover(kind, undefined, undefined, id),
    accountState(),
  ])
  const hit = page.items[0]
  if (!hit) return null
  const { title, body } = postCopy(
    { ...hit, body: hit.summary },
    locale,
    preview && kind === 'post',
  )
  return { hit, title, body }
}

export function pageMetadata(key: keyof typeof words.en) {
  return async function generateMetadata({ searchParams }: SearchPage) {
    const locale = language(await searchParams)
    return { title: `${words[locale][key]} · funraise.me` }
  }
}
