import { Deadline } from '../components/deadline'
import { Operations } from './operations'
import { ReviewFulfillment } from '../components/fulfillment'
import Link from 'next/link'
import { currentUser } from '../../lib/api/server/account'
import { completionPermissions, petitions, reviews } from '../../lib/api/server/admin'
import { Manage, More } from './manage'
import { Control } from './control'

export const dynamic = 'force-dynamic'

type Params = { lang?: string; tab?: string; cursor?: string; state?: string }
async function Panel({ tab, role, es, cursor, state }: { tab: string; role: string; es: boolean; cursor?: string; state?: string }) {
  const admin = role === 'admin'
  if (admin && tab === 'payments') return <Operations es={es} cursor={cursor} state={state} />
  if (tab === 'fulfillment') return <ReviewFulfillment es={es} cursor={cursor} />
  if (tab === 'reports' || (admin && ['accounts', 'person', 'charity'].includes(tab))) {
    return <Manage tab={tab} es={es} cursor={cursor} />
  }
  const { permissions } = await completionPermissions()
  if (admin && tab === 'settings') {
    const { settings } = await reviews()
    const labels: Record<string, string> = es ? { staff: 'Personal', moderator: 'Moderadores', person: 'Figuras públicas', brand: 'Marcas', charity: 'Organizaciones' }
      : { staff: 'Staff', moderator: 'Moderators', person: 'Public figures', brand: 'Brands', charity: 'Charities' }
    function toggle(enabled: boolean) {
      return enabled ? (es ? 'Desactivar' : 'Disable') : (es ? 'Activar' : 'Enable')
    }
    return <section className="panel stack">
      <h2>{es ? 'Aprobar peticiones cumplidas' : 'Approve completed petitions'}</h2>
      {['moderator', 'staff'].map(key => <Control key={key} es={es} endpoint="admin/permissions" data={{ role: key, enabled: !permissions[key] }} label={toggle(permissions[key]) + ' · ' + labels[key]} />)}
      <h2>{es ? 'Reseñas' : 'Reviews'}</h2>
      {Object.entries(settings).map(([type, enabled]) => <Control key={type} es={es} endpoint="review-settings" data={{ type, enabled: !enabled }} label={toggle(enabled) + ' · ' + labels[type]} />)}
    </section>
  }
  const page = await petitions(cursor)
  return <>
    {page.petitions.map(item => <article key={item.id} className="panel stack" data-pw="staff-petition">
      <h2>{item.title}</h2>
      <Deadline es={es} expiresAt={item.expiresAt} expired={item.expired} completed={!!item.evidence} />
      {item.evidence ? <>
        <blockquote>{item.evidence}</blockquote>
        {item.queued ? <p>{es ? 'Cobros solicitados' : 'Collection requested'}</p> :
          item.challenged ? <p>{es ? 'Cobros suspendidos por impugnación' : 'Collection paused for review'}</p> :
          admin && <Control es={es} endpoint={'admin/petitions/' + item.id + '/collection'} label={es ? 'Iniciar cobros' : 'Start collection'} input="collection" />}
      </> : !item.expired && permissions[role] && <Control es={es} endpoint={'admin/petitions/' + item.id + '/completion'} label={es ? 'Confirmar cumplimiento' : 'Approve completion'} input="evidence" />}
    </article>)}
    <More es={es} tab="petitions" cursor={page.nextCursor} />
  </>
}

export default async function Admin({ searchParams }: { searchParams: Promise<Params> }) {
  const [user, { lang, tab = 'petitions', cursor, state }] = await Promise.all([currentUser(), searchParams])
  const es = lang === 'es'
  if (!user || user.role === 'member') return <p>{es ? 'Acceso restringido' : 'Staff access required'}</p>
  const tabs = { fulfillment: es ? 'Verificación' : 'Verification', petitions: es ? 'Peticiones' : 'Petitions', reports: es ? 'Denuncias' : 'Reports',
    ...(user.role === 'admin' && { payments: es ? 'Pagos' : 'Payments', accounts: es ? 'Cuentas' : 'Accounts', settings: es ? 'Permisos' : 'Permissions', charity: es ? 'Organizaciones' : 'Charities', person: es ? 'Personas' : 'People' }) }
  return <section className="stack" lang={es ? 'es' : 'en'}>
    <h1 className="page-title">{es ? 'Administración' : 'Administration'}</h1>
    <nav className="row">{Object.entries(tabs).map(([key, label]) => <Link key={key} className="quiet" aria-current={key === tab ? 'page' : undefined} data-pw="admin-tab"
      href={'/admin?tab=' + key + (es ? '&lang=es' : '')}>{label}</Link>)}</nav>
    <Panel state={state} es={es} tab={tab} cursor={cursor} role={user.role} />
  </section>
}
