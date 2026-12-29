import { pageMetadata } from '../discovery-metadata'
import { words } from '../words'
import { AnnualReport } from '../../components/annual-report'
import { Privacy } from './privacy'
import { MyPledges } from '../../components/my-pledges'
import { accountState } from '../../lib/api/server/account'
import { AccountForm } from './form'

export const dynamic = 'force-dynamic'
export const generateMetadata = pageMetadata('myAccount')

export default async function Account({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string; cursor?: string; history?: string }>
}) {
  const [state, params] = await Promise.all([accountState(), searchParams])
  const es = params.lang === 'es'
  return (
    <section
      className='stack'
      lang={es ? 'es' : 'en'}
    >
      <h1 className='page-title'>{words[es ? 'es' : 'en'].myAccount}</h1>
      <AccountForm
        key={state.user?.cardId ?? state.user?.id ?? 'guest'}
        es={es}
        preview={state.preview}
        name={state.user?.name}
        saved={Boolean(state.user?.cardId)}
      />
      {state.user && (
        <MyPledges
          es={es}
          cursor={params.cursor}
          history={params.history}
          cardId={state.user.cardId}
        />
      )}
      {state.user && (
        <AnnualReport
          key={state.user.id}
          es={es}
        />
      )}
      {state.user && (
        <Privacy
          key={state.user.id}
          es={es}
          member={state.user.role === 'member'}
        />
      )}
    </section>
  )
}
