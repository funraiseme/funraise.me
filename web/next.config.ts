import type { NextConfig } from 'next'

const config: NextConfig = {
  reactCompiler: true,
  rewrites() {
    const origin = new URL(process.env.API_ORIGIN ?? 'http://127.0.0.1:3200').origin
    return [{ source: '/api/v1/:path*', destination: `${origin}/api/v1/:path*` }]
  },
}

export default config
