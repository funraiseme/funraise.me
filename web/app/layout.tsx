import { Suspense, type ReactNode } from 'react'
import { accountState } from '../lib/api/server/account'
import { Footer } from './footer'
import { Navigation } from './navigation'
import './style.css'

export const dynamic = 'force-dynamic'
export const metadata = {
  title: 'funraise.me',
  metadataBase: new URL(process.env.WEB_ORIGIN ?? 'http://127.0.0.1:3100'),
  robots: { index: false, follow: false },
}

export default async function Layout({ children }: { children: ReactNode }) {
  const { user, preview } = await accountState()
  const staff = user?.role === 'admin' || user?.role === 'moderator' || user?.role === 'staff'
  return (
    <html lang='en'>
      <body>
        <Suspense>
          <Navigation
            staff={staff}
            signedIn={Boolean(user)}
            preview={preview}
          />
        </Suspense>
        <main
          id='main-content'
          tabIndex={-1}
        >
          {children}
        </main>
        <Suspense>
          <Footer />
        </Suspense>
      </body>
    </html>
  )
}
