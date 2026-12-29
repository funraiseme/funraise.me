import Link from 'next/link'
import { href } from '../words'
import type { copy } from '../copy'

export function PledgeTerms({ locale }: { locale: keyof typeof copy }) {
  const es = locale === 'es'
  return (
    <small>
      {es
        ? 'El cobro puede comenzar en cuanto se apruebe la acción. '
        : 'Collection can start immediately after approval. '}
      <Link
        prefetch={false}
        href={href('/terms', locale)}
      >
        {es ? 'Condiciones de uso' : 'Terms of service'}
      </Link>
    </small>
  )
}
