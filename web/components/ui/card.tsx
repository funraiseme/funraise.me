import type { ComponentProps } from 'react'
import { cn } from '../../lib/utils'
export function Card({ className, ...props }: ComponentProps<'article'>) {
  return (
    <article
      data-slot='card'
      className={cn(
        'min-w-0 overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-sm',
        className,
      )}
      {...props}
    />
  )
}
export function CardContent({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot='card-content'
      className={cn('px-5 py-5 sm:px-6', className)}
      {...props}
    />
  )
}
