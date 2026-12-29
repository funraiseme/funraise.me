import { cva, type VariantProps } from 'class-variance-authority'
import type { ComponentProps } from 'react'
import { cn } from '../../lib/utils'

const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 focus-visible:ring-3 focus-visible:ring-ring/30 aria-invalid:border-destructive',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground shadow-xs hover:bg-primary/90',
        outline: 'border border-input bg-background text-foreground shadow-xs hover:bg-accent',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
      },
      size: { default: 'min-h-9 px-4 py-2', sm: 'min-h-8 px-3 py-1.5 text-xs' },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
)
type Props = Omit<ComponentProps<'button'>, 'children' | 'dangerouslySetInnerHTML'> &
  VariantProps<typeof buttonVariants> & {
    'data-pw'?: string
    type?: 'button' | 'submit'
    label: string
    busy?: boolean
  }

export function Button({
  className,
  variant = className?.includes('quiet') ? 'outline' : 'default',
  size = className?.includes('compact') ? 'sm' : 'default',
  label,
  busy,
  disabled,
  type,
  'data-pw': id = 'submit',
  ...props
}: Props) {
  return (
    <button
      data-slot='button'
      className={cn(buttonVariants({ variant, size }), className)}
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
