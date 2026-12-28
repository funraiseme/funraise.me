import type { ReactNode } from 'react'
import { copy, language, type Route } from '../copy'
import '../style.css'

export const dynamicParams = false

export function generateStaticParams() {
  return [{ locale: [] }, { locale: ['es'] }]
}

export default async function Layout({ children, params }: Route & { children: ReactNode }) {
  const locale = language(await params)
  return (
    <html lang={locale}>
      <body>
        <header>
          <strong className="brand"><span aria-hidden="true">✳</span> funraise.me</strong>
          <small>{copy[locale].preview}</small>
        </header>
        <main>{children}</main>
      </body>
    </html>
  )
}
