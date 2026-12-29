import Link from 'next/link'
import { href, words, type Locale } from '../words'

export function PublishFeedback({
  match,
  locale,
  limited,
  failed,
}: {
  match: string
  locale: Locale
  limited: boolean
  failed: boolean
}) {
  if (match)
    return (
      <output>
        {locale === 'es' ? 'Esta petición ya existe. ' : 'This petition already exists. '}
        <Link
          data-pw='duplicate-petition'
          prefetch={false}
          href={href(`/posts/${match}`, locale)}
        >
          {locale === 'es' ? 'Ver petición' : 'View petition'} →
        </Link>
      </output>
    )
  if (limited)
    return (
      <p role='alert'>
        {locale === 'es'
          ? 'Demasiadas publicaciones. Espera un minuto.'
          : 'Too many posts. Try again in a minute.'}
      </p>
    )
  return failed ? <p role='alert'>{words[locale].failed}</p> : null
}
