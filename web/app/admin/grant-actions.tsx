import { grantLabels } from './grant-labels'
import { Button } from '../../components/ui/button'
import type { Charge } from '../../lib/api/server/admin'

type Props = {
  grant: NonNullable<Charge['grant']>
  locale: 'en' | 'es'
  eligible: boolean
  busy: boolean
  own: boolean
  decide: (action: 'approve' | 'cancel' | 'start', reference?: string) => void
}

export function GrantActions({ grant, locale, eligible, busy, own, decide }: Props) {
  const labels = grantLabels[locale]
  return grant.transferReference ? (
    <>
      <small>
        {labels.reference} · <code data-pw='grant-transfer'>{grant.transferReference}</code>
      </small>
      {grant.startedAt && (
        <time dateTime={grant.startedAt}>{new Date(grant.startedAt).toISOString()}</time>
      )}
      <p>{eligible ? labels.reconcile : labels.hold}</p>
    </>
  ) : (
    <>
      {grant.approved && eligible && (
        <form
          method='post'
          autoComplete='off'
          className='stack'
          onSubmit={event => {
            event.preventDefault()
            const reference = new FormData(event.currentTarget).get('reference')
            if (typeof reference === 'string') decide('start', reference)
          }}
        >
          <label>
            {labels.reference}
            <input
              data-pw='grant-reference'
              name='reference'
              required
              maxLength={128}
              pattern='[a-zA-Z0-9][a-zA-Z0-9:._\-]{0,127}'
            />
          </label>
          <small>{labels.confirm}</small>
          <Button
            data-pw='grant-start'
            className='compact'
            label={labels.start}
            busy={busy}
          />
        </form>
      )}
      {grant.stale ? <p>{labels.reapply}</p> : <small>{labels.record}</small>}
      <div className='row'>
        {!grant.approved && !own && eligible && (
          <Button
            data-pw='grant-approve'
            type='button'
            className='compact'
            label={labels.approve}
            busy={busy}
            onClick={() => decide('approve')}
          />
        )}
        <Button
          data-pw='grant-cancel'
          type='button'
          className='compact quiet'
          label={labels.cancel}
          busy={busy}
          onClick={() => decide('cancel')}
        />
      </div>
    </>
  )
}
