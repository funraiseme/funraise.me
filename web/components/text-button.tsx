import type { ComponentProps } from 'react'

type Props = Omit<ComponentProps<'button'>, 'children' | 'dangerouslySetInnerHTML'> & {
  'data-pw'?: string
  type?: 'button' | 'submit'
  label: string
  busy?: boolean
}

export function TextButton({
  label,
  busy,
  disabled,
  type,
  'data-pw': id = 'submit',
  ...props
}: Props) {
  return (
    <button
      {...props}
      type={type === 'button' ? 'button' : 'submit'}
      data-pw={id}
      aria-busy={busy}
      disabled={disabled || busy}
    >
      {`${label}${busy ? '…' : ''}`}
    </button>
  )
}
