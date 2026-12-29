import { pageMetadata } from '../discovery-metadata'
import { words } from '../words'
import { Overview } from './overview'
import { Audit } from './audit'
import { Settings } from './settings'
import { Deadline } from '../components/deadline'
import { Operations } from './operations'
import { ReviewFulfillment } from '../components/fulfillment'
import Link from 'next/link'
import { currentUser } from '../../lib/api/server/account'
import { completionPermissions, petitions } from '../../lib/api/server/admin'
import { Manage } from './manage'
import { AdminMore } from './more'
import { Control } from './control'

export const dynamic = 'force-dynamic'
export const generateMetadata = pageMetadata('administration')

type Params = { lang?: string; tab?: string; cursor?: string; state?: string }
async function Panel({
  tab,
  role,
  userId,
  es,
  cursor,
  state,
}: Params & { tab: string; role: string; userId: string; es: boolean }) {
  const admin = role === 'admin'
  if (admin && tab === 'overview')
    return (
      <Overview
        es={es}
        cursor={cursor}
      />
    )
  if (admin && tab === 'audit')
    return (
      <Audit
        es={es}
        cursor={cursor}
      />
    )
  if (admin && tab === 'payments')
    return (
      <Operations
        userId={userId}
        es={es}
        cursor={cursor}
        state={state}
      />
    )
  if (tab === 'fulfillment')
    return (
      <ReviewFulfillment
        es={es}
        cursor={cursor}
      />
    )
  if (
    tab === 'reports' ||
    tab === 'resolved' ||
    (admin && ['accounts', 'person', 'charity'].includes(tab))
  ) {
    return (
      <Manage
        postId={state}
        tab={tab}
        es={es}
        cursor={cursor}
      />
    )
  }
  const { permissions } = await completionPermissions()
  if (admin && tab === 'settings') {
    return (
      <Settings
        es={es}
        permissions={permissions}
      />
    )
  }
  const page = await petitions(cursor)
  return (
    <>
      {page.petitions.map(item => (
        <article
          key={item.id}
          className='panel stack'
          data-pw='staff-petition'
        >
          <h2>{item.title}</h2>
          <Deadline
            es={es}
            expiresAt={item.expiresAt}
            expired={item.expired}
            completed={!!item.evidence}
          />
          {item.evidence ? (
            <>
              <blockquote>{item.evidence}</blockquote>
              {item.queued ? (
                <p>{es ? 'Cobros solicitados' : 'Collection requested'}</p>
              ) : item.challenged ? (
                <p>{es ? 'Cobros suspendidos por impugnación' : 'Collection paused for review'}</p>
              ) : (
                admin && (
                  <Control
                    es={es}
                    endpoint={`admin/petitions/${item.id}/collection`}
                    label={es ? 'Iniciar cobros' : 'Start collection'}
                    input='collection'
                  />
                )
              )}
            </>
          ) : (
            !item.expired &&
            permissions[role] && (
              <Control
                es={es}
                endpoint={`admin/petitions/${item.id}/completion`}
                label={es ? 'Confirmar cumplimiento' : 'Approve completion'}
                input='evidence'
              />
            )
          )}
        </article>
      ))}
      <AdminMore
        es={es}
        tab='petitions'
        cursor={page.nextCursor}
      />
    </>
  )
}

export default async function Admin({ searchParams }: { searchParams: Promise<Params> }) {
  const [user, { lang, tab = 'petitions', cursor, state }] = await Promise.all([
    currentUser(),
    searchParams,
  ])
  const es = lang === 'es'
  if (!user || user.role === 'member')
    return <p>{es ? 'Acceso restringido' : 'Staff access required'}</p>
  const tabs = {
    fulfillment: es ? 'Verificación' : 'Verification',
    petitions: es ? 'Peticiones' : 'Petitions',
    reports: es ? 'Denuncias' : 'Reports',
    resolved: es ? 'Historial de moderación' : 'Moderation history',
    ...(user.role === 'admin' && {
      overview: es ? 'Resumen' : 'Overview',
      audit: es ? 'Auditoría' : 'Audit log',
      payments: es ? 'Pagos' : 'Payments',
      accounts: es ? 'Cuentas' : 'Accounts',
      settings: es ? 'Permisos' : 'Permissions',
      charity: es ? 'Organizaciones' : 'Charities',
      person: es ? 'Personas' : 'People',
    }),
  }
  return (
    <section
      className='stack'
      lang={es ? 'es' : 'en'}
    >
      <h1 className='page-title'>{words[es ? 'es' : 'en'].administration}</h1>
      <nav
        aria-label={words[es ? 'es' : 'en'].administration}
        className='row'
      >
        {Object.entries(tabs).map(([key, label]) => (
          <Link
            prefetch={false}
            key={key}
            className='quiet'
            aria-current={key === tab ? 'page' : undefined}
            data-pw='admin-tab'
            href={`/admin?tab=${key}${es ? '&lang=es' : ''}`}
          >
            {label}
          </Link>
        ))}
      </nav>
      <Panel
        state={state}
        es={es}
        tab={tab}
        cursor={cursor}
        role={user.role}
        userId={user.id}
      />
    </section>
  )
}
