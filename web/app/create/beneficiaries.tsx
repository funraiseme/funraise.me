import { TextButton } from '../../components/text-button'
import { words, type Locale } from '../words'
import type { useChoices } from './use-choices'

export function Beneficiaries({
  verified,
  locale,
}: {
  verified: ReturnType<typeof useChoices>
  locale: Locale
}) {
  const text = words[locale]
  return (
    <fieldset>
      <legend>{text.charities}</legend>
      {verified.options.topics.length === 0 && <p>{text.noCharities}</p>}
      {verified.options.topics.map(item => (
        <label
          key={item.id}
          className='beneficiary'
        >
          <input
            type='checkbox'
            name='charity'
            data-pw='post-charity'
            value={item.id}
          />
          {item.name}
        </label>
      ))}
      {verified.options.nextCursor && (
        <TextButton
          type='button'
          className='quiet'
          busy={verified.loading}
          data-pw='more-charities'
          onClick={verified.handleMore}
          label={text.more}
        />
      )}
    </fieldset>
  )
}
