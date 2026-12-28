import { readPetition } from '../../lib/api/server/petitions'
import { PledgeForm } from '../pledge-form'
import Link from 'next/link'
import { copy, language, type Route } from '../copy'
import { Landscape } from '../landscape'

export const dynamic = 'force-dynamic'

type Page = Route & { searchParams: Promise<{ view?: string }> }

async function view({ params, searchParams }: Page) {
  const locale = language(await params)
  return { locale, text: copy[locale], discussing: (await searchParams).view === 'discussions' } as const
}

export async function generateMetadata(props: Page) {
  const { text, discussing } = await view(props)
  return { title: `${discussing ? text.discussions : text.petitions} · funraise.me` }
}

export default async function Page(props: Page) {
  const { locale, text, discussing } = await view(props)
  const path = locale === 'es' ? '/es' : '/'
  const alternate = locale === 'es' ? '/' : '/es'
  const examples = discussing ? [] : await Promise.all([
    { id: 'repair', title: text.repair, proof: text.proofRepair },
    { id: 'coast', title: text.coast, proof: text.proofCoast },
  ].map(async ({ id, title, proof }) => ({ id, title, proof, petition: await readPetition(id) })))
  return (
    <>
      <h1>{text.title}</h1>
      <p className="intro">{text.intro}</p>
      <nav>
        <Link href={path} data-pw="petitions" aria-current={!discussing ? 'page' : undefined}>{text.petitions}</Link>
        <Link href={path + '?view=discussions'} data-pw="discussions" aria-current={discussing ? 'page' : undefined}>{text.discussions}</Link>
        <Link href={alternate + (discussing ? '?view=discussions' : '')} data-pw="language" lang={locale === 'es' ? 'en' : 'es'}>{text.language}</Link>
      </nav>
      {discussing ? (
        <article className="discussion">
          <h2>{text.question}</h2>
          <blockquote>{text.reply}</blockquote>
        </article>
      ) : (
        <section aria-label={text.petitions}>
          {examples.map(item => (
            <article key={item.id} aria-label={item.title}>
              <Landscape coast={item.id === 'coast'} />
              <div className="content">
                <h2>{item.title}</h2>
                <PledgeForm id={item.id} petition={item.petition} locale={locale} />
                <details>
                  <summary data-pw="proof-details">{text.details}</summary>
                  <p>{item.proof}</p>
                </details>
              </div>
            </article>
          ))}
        </section>
      )}
      <p className="note">{text.note}</p>
    </>
  )
}
