import { ledgerCsv } from '../../components/ledger-csv'
import type { PetitionReport } from '../../lib/api/server/accounting'
import type { Locale } from '../words'
import { reportUrl, paymentFields } from './report'

export function PetitionDownloads({
  id,
  locale,
  ledger,
}: {
  id: string
  locale: Locale
  ledger: PetitionReport
}) {
  return (
    <div className='row'>
      <a
        className='quiet'
        data-pw='download-accounting'
        download={`funraise-${id}.json`}
        href={reportUrl(id, ledger)}
      >
        {locale === 'es' ? 'Descargar informe (JSON)' : 'Download report (JSON)'}
      </a>
      <a
        className='quiet'
        data-pw='petition-csv'
        download={`funraise-${id}.csv`}
        href={ledgerCsv(
          { petitionId: id },
          [
            'charityId',
            'charityName',
            'pledges',
            'pledgedCents',
            ...paymentFields,
            'linkedGrantCents',
            'grantMismatches',
          ],
          ledger.charities,
        )}
      >
        {locale === 'es' ? 'Descargar informe (CSV)' : 'Download report (CSV)'}
      </a>
    </div>
  )
}
