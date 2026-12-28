import Link from 'next/link'
import { accounts, reports } from '../../lib/api/server/admin'
import { topics } from '../../lib/api/server/social'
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
  if (tab === 'charity' || tab === 'person') {
    const page = await topics(tab, cursor)
    return <>
      {page.topics.map(topic => <article className="panel row" key={topic.id}>
        <h2>{topic.name}</h2><small>{topic.id}</small>
        <Control es={es} endpoint={'topics/' + topic.id}
          data={tab === 'charity' ? { verified: !topic.verified } : { publicFigure: !topic.publicFigure }}
          label={tab === 'charity'
            ? (topic.verified ? (es ? 'Revocar verificación' : 'Revoke verification') : (es ? 'Verificar' : 'Verify charity'))
            : (topic.publicFigure ? (es ? 'Marcar como privada' : 'Mark private') : (es ? 'Marcar como figura pública' : 'Mark public figure'))} />
      </article>)}
      <More es={es} tab={tab} cursor={page.nextCursor} />
    </>
  }
  return null
}
