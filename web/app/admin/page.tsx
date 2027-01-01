import { Processor } from './processor'
import { PetitionQueue } from './petitions'
import { AccessPage } from '../components/access'
import { pageMetadata } from '../discovery-metadata'
import { words } from '../words'
import { Overview } from './overview'
import { Audit } from './audit'
import { Settings } from './settings'
import { notFound } from 'next/navigation'
import { Grants } from './grants'
import { Operations } from './operations'
import { ReviewFulfillment } from '../components/fulfillment'
import Link from 'next/link'
import { currentUser } from '../../lib/api/server/account'
import { completionPermissions } from '../../lib/api/server/admin'
import { Manage } from './manage'

export const dynamic = 'force-dynamic'
export const generateMetadata = pageMetadata('administration')

type Params = { charity?: string; lang?: string; tab?: string; cursor?: string; state?: string }
async function Panel({
  charity,
  tab,
  role,
  userId,
  es,
  cursor,
  state,
}: Params & { tab: string; role: string; userId: string; es: boolean }) {
  const admin = role === 'admin'
  if (
    charity !== undefined &&
    (state !== 'grants' ||
      typeof charity !== 'string' ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(charity))
  )
    notFound()
  if (admin && tab === 'overview')
    return (
      <Overview
        es={es}
        cursor={cursor}
      />
    )
  if (admin && tab === 'processor')
    return (
      <Processor
        es={es}
        cursor={cursor}
        resolved={state === 'resolved'}
      />
    )
  if (admin && tab === 'audit')
    return (
      <Audit
        access={state === 'access'}
        es={es}
        cursor={cursor}
      />
    )
  if (admin && tab === 'grants')
    return (
      <Grants
        es={es}
        cursor={cursor}
      />
    )
  if (admin && tab === 'payments')
    return (
      <Operations
        charity={charity}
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
  return (
    <PetitionQueue
      es={es}
      cursor={cursor}
      admin={admin}
      canApprove={permissions[role]}
    />
  )
}

export default async function Admin({ searchParams }: { searchParams: Promise<Params> }) {
  const [user, { lang, tab = 'petitions', cursor, state, charity }] = await Promise.all([
    currentUser(),
    searchParams,
  ])
  const es = lang === 'es'
  if (!user || user.role === 'member')
    return (
      <AccessPage
        locale={es ? 'es' : 'en'}
        page='administration'
        signedIn={Boolean(user)}
      />
    )
  const tabs = {
    fulfillment: es ? 'Verificación' : 'Verification',
    petitions: es ? 'Peticiones' : 'Petitions',
    reports: es ? 'Denuncias' : 'Reports',
    resolved: es ? 'Historial de moderación' : 'Moderation history',
    ...(user.role === 'admin' && {
      overview: es ? 'Resumen' : 'Overview',
      processor: es ? 'Conciliación' : 'Reconciliation',
      audit: es ? 'Auditoría' : 'Audit log',
      grants: es ? 'Subvenciones' : 'Grants',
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
        charity={charity}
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
