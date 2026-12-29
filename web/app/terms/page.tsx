import { pageMetadata } from '../discovery-metadata'
import { language, words, type SearchPage } from '../words'

export const dynamic = 'force-dynamic'
export const generateMetadata = pageMetadata('terms')
export default async function Terms({ searchParams }: SearchPage) {
  const locale = language(await searchParams)
  const es = locale === 'es'
  return (
    <section
      lang={locale}
      className='stack'
    >
      <h1 className='page-title'>{words[locale].terms}</h1>
      <section className='panel stack'>
        <h2>{es ? 'Tu compromiso' : 'Your pledge'}</h2>
        <p>
          {es
            ? 'Cada compromiso corresponde al importe, la acción y la organización que elijas. Puedes cancelarlo en Mis compromisos antes de la aprobación. Si vence el plazo sin aprobación, no se cobra.'
            : 'Each pledge covers the amount, action and charity you choose. You can cancel in My pledges before approval. If the deadline passes without approval, we won’t charge you.'}
        </p>
        <h2>{es ? 'Aprobación y reclamaciones' : 'Approval and challenges'}</h2>
        <p>
          {es
            ? 'Tras la aprobación del equipo, un administrador puede iniciar el cobro de inmediato. No hay un plazo de espera garantizado. Puedes impugnar la aprobación antes de que se solicite el cobro. Las reclamaciones pendientes bloquean la solicitud.'
            : 'After staff approve completion, an administrator can start collection immediately. There is no guaranteed waiting period. You can challenge approval until collection is requested. A pending challenge blocks that request.'}
        </p>
        <p>
          {es
            ? 'Funraise recibe la donación para conceder una subvención a la organización elegida. Los pagos de prueba no transfieren dinero ni generan justificantes fiscales.'
            : 'Funraise receives the donation for a grant to the chosen charity. Test payments move no money and generate no tax receipts.'}
        </p>
      </section>
    </section>
  )
}
