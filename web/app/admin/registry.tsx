import type { RegistryEvidence } from '../../lib/api/server/admin'
import { calendar } from '../dates'

function listing(es: boolean, evidence: NonNullable<RegistryEvidence>) {
  if (evidence.stale)
    return es
      ? 'Datos desactualizados. Comprueba la situación actual.'
      : 'Stale data. Check current status.'
  if (!evidence.name)
    return es ? 'EIN ausente. Revisa la documentación.' : 'EIN absent. Review supporting documents.'
  return `${es ? 'EIN encontrado' : 'EIN listed'} · ${evidence.name} · ${evidence.codes}`
}

export function RegistryCheck({ es, evidence }: { es: boolean; evidence: RegistryEvidence }) {
  if (!evidence)
    return (
      <small>
        {es
          ? 'Comprobación pendiente en la Publicación 78 del IRS'
          : 'IRS Publication 78 check pending'}
      </small>
    )
  const { day } = calendar[es ? 'es' : 'en']
  return (
    <div>
      <p>
        <a
          data-pw='registry-source'
          href='https://www.irs.gov/charities-non-profits/search-for-tax-exempt-organizations'
        >
          {es ? 'Publicación 78 del IRS' : 'IRS Publication 78'}
        </a>
        {' · '}
        {listing(es, evidence)}
      </p>
      <small>
        {es ? 'Archivo actualizado el' : 'File modified'} {day.format(new Date(evidence.modified))}
        {' · '}
        {es ? 'Revisión del' : 'Checked'} {day.format(new Date(evidence.checked))}
      </small>
      <details>
        <summary data-pw='registry-digest'>
          {es ? 'Huella del archivo' : 'File fingerprint'}
        </summary>
        <code>SHA-256 {evidence.digest}</code>
      </details>
    </div>
  )
}
