import { pageMetadata } from '../discovery-metadata'
import Link from 'next/link'
import { href, words, type SearchPage } from '../words'
import { AnnualReport } from '../../components/annual-report'
import { Sessions } from './sessions'
import { Privacy } from './privacy'
import { MyPledges } from '../../components/my-pledges'
import { accountState } from '../../lib/api/server/account'
import { AccountForm } from './form'

export const dynamic = 'force-dynamic'
export const generateMetadata = pageMetadata('myAccount')

export default async function Account({ searchParams }: SearchPage) {
  const [state, params] = await Promise.all([accountState(), searchParams])
  const es = params.lang === 'es'
  const { petition } = params
  return (
    <section
      key={state.user?.id ?? 'guest'}
      className='stack'
      lang={es ? 'es' : 'en'}
    >
      <h1 className='page-title'>{words[es ? 'es' : 'en'].myAccount}</h1>
      {state.user && (
        <Link
          data-pw='my-public-profile'
          prefetch={false}
          href={href(`/people/${state.user.id}`, es ? 'es' : 'en')}
        >
          {es
            ? 'Mi perfil público y resultados de mis peticiones'
            : 'My public profile and petition results'}{' '}
          →
        </Link>
      )}
      {state.user?.cardReminder && (
        <p className='panel'>
          {es
            ? 'Tu tarjeta predeterminada está por vencer o ya venció. Cámbiala y revisa tus compromisos abiertos.'
            : 'Your default card is expiring or has expired. Replace it and review your open pledges.'}
        </p>
      )}
      <AccountForm
        key={state.user?.cardId ?? state.user?.id ?? 'guest'}
        es={es}
        preview={state.preview}
        name={state.user?.name}
        saved={Boolean(state.user?.cardId)}
      />
      {state.user?.cardId &&
        typeof petition === 'string' &&
        /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(petition) && (
          <Link
            className='button'
            data-pw='return-to-petition'
            prefetch={false}
            href={href(`/posts/${petition}`, es ? 'es' : 'en')}
          >
            {es ? 'Volver a la petición' : 'Return to petition'} →
          </Link>
        )}
      {state.user && (
        <MyPledges
          es={es}
          cursor={params.cursor}
          history={params.history}
          cardId={state.user.cardId}
        />
      )}
      {state.user && <AnnualReport es={es} />}
      {state.user && <Sessions es={es} />}
      {state.user && (
        <Privacy
          es={es}
          member={state.user.role === 'member'}
        />
      )}
    </section>
  )
}
