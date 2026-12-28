import { Suspense, type ReactNode } from 'react'
import { accountState } from '../lib/api/server/account'
import { Navigation } from './navigation'
import './style.css'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'funraise.me' }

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
        <main>{children}</main>
      </body>
    </html>
  )
}
