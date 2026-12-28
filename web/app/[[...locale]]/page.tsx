import Link from 'next/link'
import { copy, language, type Route } from '../copy'
import { Landscape } from '../landscape'

export const dynamic = 'force-dynamic'

type Page = Route & { searchParams: Promise<{ view?: string }> }

async function view({ params, searchParams }: Page) {
  const locale = language(await params)
  return { locale, text: copy[locale], discussing: (await searchParams).view === 'discussions' }
}

export async function generateMetadata(props: Page) {
  const { text, discussing } = await view(props)
  return { title: `${discussing ? text.discussions : text.petitions} · funraise.me` }
}

export default async function Page(props: Page) {
  const { locale, text, discussing } = await view(props)
  const path = locale === 'es' ? '/es' : '/'
  const alternate = locale === 'es' ? '/' : '/es'
  const dollars = new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
  const examples = [
    { title: text.repair, proof: text.proofRepair, amount: 4820, charity: 'Evergreen Trails', coast: false },
    { title: text.coast, proof: text.proofCoast, amount: 3190, charity: 'The Blue Bay Fund', coast: true },
  ]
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
            <article key={item.charity} aria-label={item.charity}>
              <Landscape coast={item.coast} />
              <div className="content">
                <span>{text.benefit} <b>{item.charity}</b></span>
                <h2>{item.title}</h2>
                <p><strong>{dollars.format(item.amount)}</strong> {text.pledged}</p>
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
