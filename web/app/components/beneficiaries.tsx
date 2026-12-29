import { canPledge } from '../pledge-eligibility'
import type { Post } from '../../lib/api/server/social'
import { words, type Locale } from '../words'
import { copy } from '../copy'
import { formatUSD } from '../money'

type Charity = Post['charities'][number]
type Props = {
  charities: Charity[]
  preview: boolean
  locale: Locale
  selectedId?: string
  setChoice: (id: string) => void
}
export function Beneficiaries({ charities, preview, locale, selectedId, setChoice }: Props) {
  const labels = words[locale]
  const text = copy[locale]
  const money = formatUSD(locale)
  return charities.map(charity => (
    <label
      className='beneficiary'
      key={charity.id}
    >
      <input
        type='radio'
        data-pw='beneficiary'
        name='charity'
        value={charity.id}
        disabled={!canPledge(charity)}
        required
        checked={charity.id === selectedId}
        onChange={() => setChoice(charity.id)}
      />
      <b>{charity.name}</b>
      <span>{money(charity.pledgedCents)}</span>
      {!charity.verified && <small>{labels.unverifiedBeneficiary}</small>}
      {charity.ownCents !== null && (
        <small>
          {preview ? text.yourPledge : labels.own} · {money(charity.ownCents)}
        </small>
      )}
    </label>
  ))
}
