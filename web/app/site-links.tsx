import { Search, Landmark, Tags, Users, ShieldCheck, Bell } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { href, words, type Locale } from './words'

type Props = {
  locale: Locale
  closeMenu: () => void
  open: boolean
  signedIn: boolean
  staff: boolean
}

export function SiteLinks({ locale, closeMenu, open, signedIn, staff }: Props) {
  const text = words[locale]
  const path = usePathname()
  return (
    <nav
      className='site-nav'
      id='site-links'
      aria-label={locale === 'es' ? 'Principal' : 'Main'}
      data-open={open}
    >
      <Link
        prefetch={false}
        onNavigate={closeMenu}
        href={href('/search', locale)}
        data-pw='search'
        aria-current={path === '/search' ? 'page' : undefined}
      >
        <Search
          size={16}
          aria-hidden='true'
        />
        {locale === 'es' ? 'Buscar' : 'Search'}
      </Link>
      <Link
        prefetch={false}
        onNavigate={closeMenu}
        href={href('/topics', locale)}
        data-pw='topics'
        aria-current={path === '/topics' ? 'page' : undefined}
      >
        <Tags
          size={16}
          aria-hidden='true'
        />
        {text.topics}
      </Link>
      <Link
        prefetch={false}
        onNavigate={closeMenu}
        href={href('/people', locale)}
        data-pw='people'
        aria-current={path === '/people' ? 'page' : undefined}
      >
        <Users
          size={16}
          aria-hidden='true'
        />
        {text.people}
      </Link>
      <Link
        prefetch={false}
        onNavigate={closeMenu}
        href={href('/accounting', locale)}
        data-pw='ledger'
        aria-current={path === '/accounting' ? 'page' : undefined}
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
          onNavigate={closeMenu}
          href={href('/notifications', locale)}
          data-pw='inbox'
          aria-current={path === '/notifications' ? 'page' : undefined}
        >
          <Bell
            size={16}
            aria-hidden='true'
          />
          {text.notifications}
        </Link>
      )}
      {staff && (
        <Link
          prefetch={false}
          onNavigate={closeMenu}
          href={href('/admin', locale)}
          data-pw='staff'
          aria-current={path === '/admin' ? 'page' : undefined}
        >
          <ShieldCheck
            size={16}
            aria-hidden='true'
          />
          {text.admin}
        </Link>
      )}
    </nav>
  )
}
