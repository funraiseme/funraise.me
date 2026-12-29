import { progress } from '../../lib/api/server/progress'
import type { Post } from '../../lib/api/server/social'
import { calendar } from '../dates'
import { formatUSD } from '../money'
import type { Locale } from '../words'
import { Share } from './share'

export async function Progress({ post, locale }: { post: Post; locale: Locale }) {
  const data = await progress(post.id)
  const es = locale === 'es'
  const money = formatUSD(locale)
  const amount = BigInt(post.pledgedCents)
  const milestones = [1000n, 5000n, 10000n, 25000n, 50000n, 100000n, 500000n, 1000000n]
  const next = milestones.find(value => value > amount) ?? (amount / 1000000n + 1n) * 1000000n
  const timeline = [
    [post.createdAt, es ? 'Petición publicada' : 'Petition published'],
    [data.firstPledge, es ? 'Primer compromiso activo' : 'First active pledge'],
    [post.expired ? post.expiresAt : null, es ? 'Plazo vencido' : 'Deadline passed'],
    [data.approved, es ? 'Cumplimiento aprobado' : 'Completion approved'],
    [data.requested, es ? 'Cobro solicitado' : 'Collection requested'],
    [data.settled, es ? 'Primera donación liquidada' : 'First donation settled'],
    [data.granted, es ? 'Primera subvención registrada' : 'First grant recorded'],
  ] as const
  return (
    <section
      className='panel stack'
      data-pw='petition-progress'
    >
      <h2>{es ? 'Progreso' : 'Progress'}</h2>
      <div className='row between'>
        <strong>
          {es ? 'Personas que apoyan' : 'Supporters'} · {data.supporters}
        </strong>
        <span>
          {es ? 'Comprometido' : 'Pledged'} · {money(post.pledgedCents)}
        </span>
      </div>
      {!post.completed && !post.expired && (
        <label className='stack'>
          {es ? 'Próximo hito de compromisos' : 'Next pledge milestone'} · {money(String(next))}
          <progress
            value={Number((amount * 10000n) / next)}
            max={10000}
          />
          <small>
            {es
              ? 'El hito no activa el cobro.'
              : 'Reaching this milestone does not trigger a charge.'}
          </small>
        </label>
      )}
      <ol className='journey'>
        {timeline.map(([at, label]) =>
          at ? (
            <li key={label}>
              <span>{label}</span>
              <time dateTime={at}>{calendar[locale].minute.format(new Date(at))} UTC</time>
            </li>
          ) : null,
        )}
      </ol>
      <Share
        id={post.id}
        title={post.title}
        locale={locale}
      />
    </section>
  )
}
