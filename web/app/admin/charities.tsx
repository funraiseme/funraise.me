import { calendar } from '../dates'
import { pendingCharities, topics } from '../../lib/api/server/social'
import { Decision } from './decision'
import { AdminMore } from './more'
import { Control } from './control'

export async function CharityQueue({ es, cursor }: { es: boolean; cursor?: string }) {
  const verifiedPage = cursor?.startsWith('verified-')
  const [queue, verified] = await Promise.all([
    pendingCharities(verifiedPage ? undefined : cursor),
    topics('charity', verifiedPage ? cursor?.slice('verified-'.length) : undefined, true),
  ])
  return (
    <>
      <h2>{es ? 'Solicitudes pendientes' : 'Pending applications'}</h2>
      {!queue.applications.length && (
        <p>{es ? 'Sin solicitudes pendientes.' : 'No applications awaiting review.'}</p>
      )}
      {queue.applications.map(application => (
        <article
          className='panel stack'
          key={application.id}
        >
          <h3>{application.name}</h3>
          <small>
            {application.charityId} ·{' '}
            {calendar[es ? 'es' : 'en'].day.format(new Date(application.createdAt))}
          </small>
          <p>
            {application.legalName} · EIN {application.ein}
          </p>
          <p>{application.website}</p>
          <blockquote>{application.evidence}</blockquote>
          <Decision
            own={application.own}
            id={application.id}
            es={es}
            limit={queue.reasonLimit}
          />
        </article>
      ))}
      <AdminMore
        es={es}
        tab='charity'
        cursor={queue.nextCursor}
      />
      <h2>{es ? 'Organizaciones aprobadas' : 'Approved charities'}</h2>
      {verified.topics.map(topic => (
        <article
          className='panel row'
          key={topic.id}
        >
          <h3>{topic.name}</h3>
          <small>{topic.id}</small>
          <Control
            es={es}
            endpoint={`topics/${topic.id}`}
            data={{ verified: false }}
            label={es ? 'Revocar verificación' : 'Revoke verification'}
          />
        </article>
      ))}
      <AdminMore
        es={es}
        tab='charity'
        cursor={verified.nextCursor && `verified-${verified.nextCursor}`}
      />
    </>
  )
}
