'use client'

import { Button } from '../../components/ui/button'
import Link from 'next/link'
import { usePathname, useSearchParams, useRouter } from 'next/navigation'
import { href } from '../words'

export function Recovery({ reset, firstPage }: { reset?: () => void; firstPage?: string }) {
  const router = useRouter()
  const path = usePathname()
  const params = useSearchParams()
  const es = path === '/es' || params.get('lang') === 'es'
  return (
    <section
      lang={es ? 'es' : 'en'}
      className='panel stack narrow'
    >
      <h1 className='page-title'>
        {es ? 'No se pudo cargar esta página' : 'This page couldn’t load'}
      </h1>
      <p role='alert'>
        {firstPage
          ? es
            ? 'El enlace de esta página ya no es válido.'
            : 'This page link is invalid.'
          : es
            ? 'Si acabas de confirmar un compromiso, consulta tu cuenta antes de repetirlo.'
            : 'If you just confirmed a pledge, check your account before submitting it again.'}
      </p>
      <div className='row'>
        <Button
          type='button'
          data-pw='recover-page'
          onClick={firstPage ? () => router.replace(firstPage) : reset}
          label={
            firstPage
              ? es
                ? 'Volver a la primera página'
                : 'Back to first page'
              : es
                ? 'Volver a intentar'
                : 'Try again'
          }
        />
        <Link
          prefetch={false}
          href={href('/account', es ? 'es' : 'en')}
        >
          {es ? 'Mi cuenta' : 'My account'}
        </Link>
        <Link
          prefetch={false}
          href={href('/', es ? 'es' : 'en')}
        >
          {es ? 'Inicio' : 'Home'}
        </Link>
      </div>
    </section>
  )
}
