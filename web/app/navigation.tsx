'use client'

import Link from 'next/link'
import { useEffect } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { copy } from './copy'
import { href, words } from './words'

type Props = { staff: boolean; signedIn: boolean; preview: boolean }

export function Navigation({ staff, signedIn, preview }: Props) {
  const path = usePathname()
  const params = useSearchParams()
  const locale = path === '/es' || params.get('lang') === 'es' ? 'es' : 'en'
  useEffect(() => {
    document.documentElement.lang = locale
    document.documentElement.setAttribute('data-hydrated', 'true')
    return () => document.documentElement.removeAttribute('data-hydrated')
  }, [locale])
  const text = words[locale]
  const alternate = locale === 'es' ? 'en' : 'es'
  const languagePath = href(path === '/es' ? '/' : path, alternate, Object.fromEntries(params))
  return (
    <header lang={locale}>
      <Link
        className='brand'
        data-pw='home'
        href={href('/', locale)}
      >
        <span aria-hidden='true'>✳</span> funraise.me
      </Link>
      <nav className='site-nav'>
        <Link
          href={href('/topics', locale)}
          prefetch={false}
          data-pw='topics'
        >
          {text.topics}
        </Link>
        <Link
          href={href('/people', locale)}
          data-pw='people'
        >
          {text.people}
        </Link>
        <Link
          href={href('/accounting', locale)}
          data-pw='ledger'
        >
          {text.ledger}
        </Link>
        {signedIn && (
          <Link
            prefetch={false}
            href={href('/notifications', locale)}
            data-pw='inbox'
          >
            {locale === 'es' ? 'Notificaciones' : 'Notifications'}
          </Link>
        )}
        {staff && (
          <Link
            prefetch={false}
            href={href('/admin', locale)}
            data-pw='staff'
          >
            {text.admin}
          </Link>
        )}
        <Link
          href={languagePath}
          data-pw='language'
          lang={alternate}
        >
          {copy[locale].language}
        </Link>
      </nav>
      <div className='row top-actions'>
        <Link
          prefetch={false}
          href={href('/account', locale)}
          data-pw='account'
        >
          {signedIn ? text.account : text.signIn}
        </Link>
        {signedIn && (
          <Link
            prefetch={false}
            href={href('/create', locale)}
            className='button compact'
            data-pw='create'
          >
            + {text.create}
          </Link>
        )}
      </div>
      {preview && <span className='preview'>{copy[locale].preview}</span>}
    </header>
  )
}
