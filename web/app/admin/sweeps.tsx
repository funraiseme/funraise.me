import type { overview } from '../../lib/api/server/overview'

type Sweeps = Awaited<ReturnType<typeof overview>>['sweeps']
const titles = {
  statements: ['Statement checks', 'Verificación de extractos'],
  settlements: ['Settlements', 'Liquidaciones'],
  refunds: ['Refunds', 'Reembolsos'],
  recovery: ['Unconfirmed payments', 'Pagos sin confirmar'],
}

function age(seconds: number) {
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min`
}

function status(item: Sweeps[number], es: boolean) {
  if (item.scanSeconds === null) return es ? 'Sin señal' : 'No signal'
  if (item.stalled) return es ? 'Retrasado' : 'Overdue'
  return es ? 'Al día' : 'On schedule'
}

export function SweepStatus({ es, sweeps }: { es: boolean; sweeps: Sweeps }) {
  return (
    <section className='stack'>
      <h2>{es ? 'Actividad de los procesos de pago' : 'Payment scan activity'}</h2>
      <p>
        {es
          ? 'Un proceso se marca como retrasado tras tres intervalos sin completar una página. Una revisión sin registros también cuenta. La actividad no confirma el resultado de los pagos.'
          : 'A scan is overdue after three intervals without a completed page. An empty check counts. Activity does not confirm payment outcomes.'}
      </p>
      <div className='grid'>
        {sweeps.map(item => (
          <article
            key={item.name}
            className='panel stack'
          >
            <h3>{titles[item.name][es ? 1 : 0]}</h3>
            <strong>{status(item, es)}</strong>
            {item.scanSeconds !== null && (
              <p>
                {es ? 'Tiempo desde la última revisión' : 'Time since last scan'} ·{' '}
                {age(item.scanSeconds)}
              </p>
            )}
            {item.checkpointSeconds === null ? (
              <p>{es ? 'Sin página pendiente' : 'No pending page'}</p>
            ) : (
              <p>
                {es
                  ? 'Otra página pendiente. Antigüedad del punto de control'
                  : 'Next page pending. Checkpoint age'}{' '}
                · {age(item.checkpointSeconds)}
              </p>
            )}
          </article>
        ))}
      </div>
    </section>
  )
}
