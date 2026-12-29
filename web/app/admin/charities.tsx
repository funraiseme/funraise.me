import { RegistryCheck } from './registry'
import { calendar } from '../dates'
import Link from 'next/link'
import { verifiedCharities } from '../../lib/api/server/admin'
import { pendingCharities } from '../../lib/api/server/social'
import { Decision } from './decision'
import { AdminMore } from './more'
import { Control } from './control'

export async function CharityQueue({ es, cursor }: { es: boolean; cursor?: string }) {
  const due = cursor?.startsWith('due-') ?? false
  const verifiedPage = due || cursor?.startsWith('verified-')
  const [queue, verified] = await Promise.all([
    pendingCharities(verifiedPage ? undefined : cursor),
    verifiedCharities(verifiedPage ? cursor?.slice(due ? 4 : 9) || undefined : undefined, due),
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
          <RegistryCheck
            es={es}
            evidence={application.registry}
          />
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
      <Link
        prefetch={false}
        data-pw='eligibility-filter'
        href={`/admin?tab=charity${due ? '' : '&cursor=due-'}${es ? '&lang=es' : ''}`}
      >
        {due
          ? es
            ? 'Ver todas'
            : 'Show all'
          : es
            ? 'Revisar tras 90 días'
            : 'Due for review after 90 days'}
      </Link>
      {verified.items.map(topic => (
        <article
          className='panel row'
          key={topic.id}
        >
          <h3>{topic.name}</h3>
          <small>
            {topic.id} · {es ? 'Verificada' : 'Verified'}{' '}
            {calendar[es ? 'es' : 'en'].day.format(new Date(topic.verifiedAt))}
          </small>
          {topic.due && <strong>{es ? 'Revisión pendiente' : 'Review due'}</strong>}
          {topic.legalName && (
            <>
              <small>
                {topic.legalName} · EIN {topic.ein}
              </small>
              <RegistryCheck
                es={es}
                evidence={topic.registry}
              />
              <Control
                es={es}
                endpoint={`admin/eligibility/${topic.id}`}
                input='eligibility'
                data={{ revision: topic.revision }}
                label={es ? 'Renovar verificación' : 'Renew verification'}
              />
            </>
          )}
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
        cursor={verified.nextCursor && `${due ? 'due' : 'verified'}-${verified.nextCursor}`}
      />
    </>
  )
}
