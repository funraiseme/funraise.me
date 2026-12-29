import Form from 'next/form'
import { Button } from '../../components/ui/button'
import type { Locale } from '../words'

export function MonthPicker({
  locale,
  month,
  current,
}: {
  locale: Locale
  month?: string
  current: string
}) {
  return (
    <Form
      prefetch={false}
      action='/accounting'
      className='panel stack'
    >
      {locale === 'es' && (
        <input
          type='hidden'
          name='lang'
          value='es'
        />
      )}
      <label>
        {locale === 'es' ? 'Mes del informe (UTC, AAAA-MM)' : 'Report month (UTC, YYYY-MM)'}
        <input
          data-pw='report-month'
          name='month'
          type='month'
          pattern='[0-9]{4}-(0[1-9]|1[0-2])'
          required
          max={current}
          defaultValue={month ?? current}
        />
      </label>
      <Button
        data-pw='view-month'
        label={locale === 'es' ? 'Ver informe mensual' : 'View monthly report'}
      />
    </Form>
  )
}
