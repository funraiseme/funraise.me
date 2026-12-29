import Link from 'next/link'
import { href, words, type Locale } from '../words'

export function SignIn({ locale }: { locale: Locale }) {
  return (
    <Link
      prefetch={false}
      className='button'
      data-pw='sign-in'
      href={href('/account', locale)}
    >
      {words[locale].signedOut}
    </Link>
  )
}

export function AccessPage({
  locale,
  page,
  signedIn = false,
}: {
  locale: Locale
  page: 'notifications' | 'create' | 'administration'
  signedIn?: boolean
}) {
  return (
    <section
      lang={locale}
      className='stack narrow'
    >
      <h1 className='page-title'>{words[locale][page]}</h1>
      {page === 'administration' && (
        <p>{locale === 'es' ? 'Acceso restringido al personal.' : 'Staff access required'}</p>
      )}
      {!signedIn && (
        <div>
          <SignIn locale={locale} />
        </div>
      )}
    </section>
  )
}
