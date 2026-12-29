'use client'

import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { href } from './words'

export function Footer() {
  const path = usePathname()
  const params = useSearchParams()
  const locale = path === '/es' || params.get('lang') === 'es' ? 'es' : 'en'
  return (
    <footer
      className='row between'
      lang={locale}
    >
      <strong>funraise.me</strong>
      <Link
        prefetch={false}
        data-pw='terms-link'
        href={href('/terms', locale)}
      >
        {locale === 'es' ? 'Términos de servicio' : 'Terms of service'}
      </Link>
    </footer>
  )
}
