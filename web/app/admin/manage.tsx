import { calendar } from '../dates'
import { Cases } from './cases'
import { CharityQueue } from './charities'
import { AdminMore } from './more'
import { accounts, reports } from '../../lib/api/server/admin'
import { topics } from '../../lib/api/server/social'
import { Control } from './control'

export async function Manage({
  tab,
  es,
  cursor,
  postId,
}: {
  postId?: string
  tab: string
  es: boolean
  cursor?: string
}) {
  if (tab === 'reports' || tab === 'resolved') {
    const filter =
      postId && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu.test(postId) ? postId : undefined
    const history = tab === 'resolved'
    const date = calendar[es ? 'es' : 'en'].minute
    const page = await reports(cursor, history, filter)
    return (
      <>
        <Cases
          key={page.reports.map(row => row.id).join()}
          rows={page.reports.map(row => ({
            ...row,
            createdAt: date.format(new Date(row.createdAt)),
            resolvedAt: row.resolvedAt && date.format(new Date(row.resolvedAt)),
          }))}
          es={es}
          history={history}
          postId={filter}
        />
        <AdminMore
          es={es}
          tab={tab}
          cursor={page.nextCursor}
          state={filter}
        />
      </>
    )
  }
  if (tab === 'accounts') {
    const page = await accounts(cursor)
    return (
      <>
        {page.users.map(user => (
          <article
            key={user.id}
            className='panel stack'
          >
            <h2>{user.name}</h2>
            <small>{user.id}</small>
            {user.role === 'admin' ? (
              <p>{es ? 'Administrador' : 'Administrator'}</p>
            ) : (
              <>
                <Control
                  es={es}
                  endpoint={`admin/accounts/${user.id}`}
                  input='role'
                  data={{ role: user.role }}
                  label={es ? 'Guardar rol' : 'Save role'}
                />
                <Control
                  es={es}
                  endpoint={`admin/accounts/${user.id}`}
                  data={{ suspended: !user.suspended }}
                  label={
                    user.suspended ? (es ? 'Restaurar' : 'Restore') : es ? 'Suspender' : 'Suspend'
                  }
                />
              </>
            )}
          </article>
        ))}
        <AdminMore
          es={es}
          tab={tab}
          cursor={page.nextCursor}
        />
      </>
    )
  }
  if (tab === 'charity')
    return (
      <CharityQueue
        es={es}
        cursor={cursor}
      />
    )
  if (tab === 'person') {
    const page = await topics(tab, cursor)
    return (
      <>
        {page.topics.map(topic => (
          <article
            className='panel row'
            key={topic.id}
          >
            <h2>{topic.name}</h2>
            <small>{topic.id}</small>
            <Control
              es={es}
              endpoint={`topics/${topic.id}`}
              data={{ publicFigure: !topic.publicFigure }}
              label={
                topic.publicFigure
                  ? es
                    ? 'Marcar como privada'
                    : 'Mark private'
                  : es
                    ? 'Marcar como figura pública'
                    : 'Mark public figure'
              }
            />
          </article>
        ))}
        <AdminMore
          es={es}
          tab={tab}
          cursor={page.nextCursor}
        />
      </>
    )
  }
  return null
}
