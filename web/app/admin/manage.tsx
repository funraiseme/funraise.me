import Link from 'next/link'
import { accounts, reports } from '../../lib/api/server/admin'
import { Decision } from './decision'
import { pendingCharities, topics } from '../../lib/api/server/social'
import { Control } from './control'

export function More({ es, tab, cursor }: { es: boolean; tab: string; cursor: string | null }) {
  return cursor ? <Link data-pw="admin-more" href={'/admin?tab=' + tab + '&cursor=' + encodeURIComponent(cursor) + (es ? '&lang=es' : '')}>{es ? 'Siguiente' : 'Next page'}</Link> : null
}

export async function Manage({ tab, es, cursor }: { tab: string; es: boolean; cursor?: string }) {
  if (tab === 'reports') {
    const page = await reports(cursor)
    return <>
      {!page.reports.length && <p>{es ? 'Sin denuncias pendientes.' : 'No open reports.'}</p>}
      {page.reports.map(report => <article className="panel stack" key={report.id}>
        <h2>{report.title}</h2><p>{report.body}</p><blockquote>{report.reporterName} · {report.reason}</blockquote>
        <div className="row">{['hide', 'dismiss'].map(action => <Control key={action} es={es} endpoint={'reports/' + report.id} data={{ action }}
          label={action === 'hide' ? (es ? 'Ocultar' : 'Hide content') : (es ? 'Descartar' : 'Dismiss')} />)}</div>
      </article>)}
      <More es={es} tab={tab} cursor={page.nextCursor} />
    </>
  }
  if (tab === 'accounts') {
    const page = await accounts(cursor)
    return <>
      {page.users.map(user => <article key={user.id} className="panel stack">
        <h2>{user.name}</h2><small>{user.id}</small>
        {user.role === 'admin' ? <p>{es ? 'Administrador' : 'Administrator'}</p> : <>
          <Control es={es} endpoint={'admin/accounts/' + user.id} input="role" data={{ role: user.role }} label={es ? 'Guardar rol' : 'Save role'} />
          <Control es={es} endpoint={'admin/accounts/' + user.id} data={{ suspended: !user.suspended }}
            label={user.suspended ? (es ? 'Restaurar' : 'Restore') : (es ? 'Suspender' : 'Suspend')} />
        </>}
      </article>)}
      <More es={es} tab={tab} cursor={page.nextCursor} />
    </>
  }
  if (tab === 'charity') return <CharityQueue es={es} cursor={cursor} />
  if (tab === 'person') {
    const page = await topics(tab, cursor)
    return <>
      {page.topics.map(topic => <article className="panel row" key={topic.id}>
        <h2>{topic.name}</h2><small>{topic.id}</small>
        <Control es={es} endpoint={'topics/' + topic.id} data={{ publicFigure: !topic.publicFigure }}
          label={topic.publicFigure ? (es ? 'Marcar como privada' : 'Mark private') : (es ? 'Marcar como figura pública' : 'Mark public figure')} />
      </article>)}
      <More es={es} tab={tab} cursor={page.nextCursor} />
    </>
  }
  return null
}

async function CharityQueue({ es, cursor }: { es: boolean; cursor?: string }) {
  const verifiedPage = cursor?.startsWith('verified-')
  const [queue, verified] = await Promise.all([
    pendingCharities(verifiedPage ? undefined : cursor),
    topics('charity', verifiedPage ? cursor?.slice('verified-'.length) : undefined, true),
  ])
  return <>
    <h2>{es ? 'Solicitudes pendientes' : 'Pending applications'}</h2>
    {!queue.applications.length && <p>{es ? 'Sin solicitudes pendientes.' : 'No applications awaiting review.'}</p>}
    {queue.applications.map(application => <article className="panel stack" key={application.id}>
      <h3>{application.name}</h3>
      <small>{application.charityId} · {new Intl.DateTimeFormat(es ? 'es' : 'en').format(new Date(application.createdAt))}</small>
      <p>{application.legalName} · EIN {application.ein}</p>
      <p>{application.website}</p>
      <blockquote>{application.evidence}</blockquote>
      <Decision own={application.own} id={application.id} es={es} limit={queue.reasonLimit} />
    </article>)}
    <More es={es} tab="charity" cursor={queue.nextCursor} />
    <h2>{es ? 'Organizaciones aprobadas' : 'Approved charities'}</h2>
    {verified.topics.map(topic => <article className="panel row" key={topic.id}>
      <h3>{topic.name}</h3><small>{topic.id}</small>
      <Control es={es} endpoint={'topics/' + topic.id} data={{ verified: false }}
        label={es ? 'Revocar verificación' : 'Revoke verification'} />
    </article>)}
    <More es={es} tab="charity" cursor={verified.nextCursor && 'verified-' + verified.nextCursor} />
  </>
}
