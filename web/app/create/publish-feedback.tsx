import Link from 'next/link'
import { href, words, type Locale } from '../words'

export type PublishError =
  | 'session'
  | 'limited'
  | 'failed'
  | 'charities'
  | 'deadline'
  | 'unconfirmed'

export function PublishFeedback({
  match,
  locale,
  error,
}: {
  match: string
  locale: Locale
  error?: PublishError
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
  if (!error) return null
  const es = locale === 'es'
  if (error === 'session')
    return (
      <p role='alert'>
        {es ? 'Tu sesión ha caducado. ' : 'Your session has expired. '}
        <a
          data-pw='publish-sign-in'
          href={href('/account', locale)}
          target='_blank'
          rel='noopener noreferrer'
        >
          {es ? 'Inicia sesión en otra pestaña' : 'Open a new tab to sign in'}
        </a>
        {es
          ? ' y vuelve aquí para publicar tu borrador.'
          : ', then return here to publish your draft.'}
      </p>
    )
  const text = words[locale]
  const messages = {
    limited: es
      ? 'Demasiadas publicaciones. Espera un minuto.'
      : 'Too many posts. Try again in a minute.',
    failed: text.failed,
    deadline: text.future,
    charities: text.charities,
    unconfirmed: es
      ? 'No pudimos confirmar la publicación. Comprueba tu conexión y revisa tu perfil público antes de volver a publicar.'
      : 'We couldn’t confirm publication. Check your connection and your public profile before publishing again.',
  }
  return <p role='alert'>{messages[error]}</p>
}
