import type { MetadataRoute } from 'next'
import { connection } from 'next/server'
export default async function robots(): Promise<MetadataRoute.Robots> {
  await connection()
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: [
        '/admin',
        '/account$',
        '/account?',
        '/notifications',
        '/create',
        '/search',
        '/api/',
      ],
    },
    sitemap: new URL('/sitemap.xml', process.env.WEB_ORIGIN ?? 'http://127.0.0.1:3100').href,
  }
}
