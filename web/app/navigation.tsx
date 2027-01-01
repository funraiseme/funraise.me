'use client'

import { HandHeart, Languages, FlaskConical } from 'lucide-react'
import { SiteLinks } from './site-links'
import { Button } from '../components/ui/button'
import { Badge } from '../components/ui/badge'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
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
  const [expanded, setExpanded] = useState<string>()
  const open = expanded === path
  const toggle = useRef<HTMLButtonElement>(null)
  function closeMenu() {
    setExpanded(undefined)
  }
  useEffect(() => {
    if (!open) return undefined
    function dismiss(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setExpanded(undefined)
        toggle.current?.focus()
      }
    }
    document.addEventListener('keydown', dismiss)
    return () => document.removeEventListener('keydown', dismiss)
  }, [open])
  const text = words[locale]
  const alternate = locale === 'es' ? 'en' : 'es'
  const languagePath = href(path === '/es' ? '/' : path, alternate, Object.fromEntries(params))
  return (
    <header lang={locale}>
      <a
        data-pw='skip-content'
        className='skip-content'
        href='#main-content'
      >
        {locale === 'es' ? 'Saltar al contenido' : 'Skip to content'}
      </a>
      <Link
        prefetch={false}
        onNavigate={closeMenu}
        className='brand'
        data-pw='home'
        href={href('/', locale)}
      >
        <span>
          <HandHeart
            aria-hidden='true'
            size={22}
          />
        </span>{' '}
        funraise.me
      </Link>
      <Button
        ref={toggle}
        variant='outline'
        label={open ? '×' : '☰'}
        type='button'
        aria-controls='site-links'
        aria-expanded={open}
        className='menu-toggle'
        data-pw='menu-toggle'
        aria-label={locale === 'es' ? 'Menú' : 'Menu'}
        onClick={() => setExpanded(open ? undefined : path)}
      />
      <SiteLinks
        locale={locale}
        open={open}
        staff={staff}
        signedIn={signedIn}
        closeMenu={closeMenu}
      />

      {/* Hydrate the header, results and footer from the same localized document. */}
      <a
        href={languagePath}
        data-pw='language'
        lang={alternate}
        className='language'
      >
        <Languages
          size={16}
          aria-hidden='true'
        />
        {copy[locale].language}
      </a>
      <div className='row top-actions'>
        <Link
          prefetch={false}
          onNavigate={closeMenu}
          href={href('/account', locale)}
          data-pw='account'
          aria-current={path === '/account' ? 'page' : undefined}
          className={signedIn ? 'quiet compact' : 'button compact'}
        >
          {signedIn ? text.account : text.signIn}
        </Link>
        {signedIn && (
          <Link
            prefetch={false}
            onNavigate={closeMenu}
            href={href('/create', locale)}
            className='button compact'
            data-pw='create'
            aria-current={path === '/create' ? 'page' : undefined}
          >
            + {text.create}
          </Link>
        )}
      </div>
      {preview && (
        <Badge className='preview'>
          <FlaskConical
            size={13}
            aria-hidden='true'
          />
          {copy[locale].preview}
        </Badge>
      )}
    </header>
  )
}
