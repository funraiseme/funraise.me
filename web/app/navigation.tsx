'use client'

import {
  HandHeart,
  Languages,
  Search,
  Landmark,
  Tags,
  Users,
  ShieldCheck,
  Bell,
  FlaskConical,
} from 'lucide-react'
import { Badge } from '../components/ui/badge'
import Link from 'next/link'
import { useEffect, useState } from 'react'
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
  const text = words[locale]
  const alternate = locale === 'es' ? 'en' : 'es'
  const languagePath = href(path === '/es' ? '/' : path, alternate, Object.fromEntries(params))
  return (
    <header lang={locale}>
      <Link
        prefetch={false}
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
      <button
        type='button'
        aria-controls='site-links'
        aria-expanded={open}
        className='menu-toggle quiet'
        data-pw='menu-toggle'
        aria-label={locale === 'es' ? 'Menú' : 'Menu'}
        onClick={() => setExpanded(open ? undefined : path)}
      >
        <span aria-hidden='true'>{open ? '×' : '☰'}</span>
      </button>
      <nav
        className='site-nav'
        id='site-links'
        data-open={open}
      >
        <Link
          prefetch={false}
          href={href('/search', locale)}
          data-pw='search'
        >
          <Search
            size={16}
            aria-hidden='true'
          />
          {locale === 'es' ? 'Buscar' : 'Search'}
        </Link>
        <Link
          prefetch={false}
          href={href('/topics', locale)}
          data-pw='topics'
        >
          <Tags
            size={16}
            aria-hidden='true'
          />
          {text.topics}
        </Link>
        <Link
          prefetch={false}
          href={href('/people', locale)}
          data-pw='people'
        >
          <Users
            size={16}
            aria-hidden='true'
          />
          {text.people}
        </Link>
        <Link
          prefetch={false}
          href={href('/accounting', locale)}
          data-pw='ledger'
        >
          <Landmark
            size={16}
            aria-hidden='true'
          />
          {text.ledger}
        </Link>
        {signedIn && (
          <Link
            prefetch={false}
            href={href('/notifications', locale)}
            data-pw='inbox'
          >
            <Bell
              size={16}
              aria-hidden='true'
            />
            {locale === 'es' ? 'Notificaciones' : 'Notifications'}
          </Link>
        )}
        {staff && (
          <Link
            prefetch={false}
            href={href('/admin', locale)}
            data-pw='staff'
          >
            <ShieldCheck
              size={16}
              aria-hidden='true'
            />
            {text.admin}
          </Link>
        )}
      </nav>
      <Link
        prefetch={false}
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
      </Link>
      <div className='row top-actions'>
        <Link
          prefetch={false}
          href={href('/account', locale)}
          data-pw='account'
          className={signedIn ? 'quiet compact' : 'button compact'}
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
