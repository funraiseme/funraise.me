import type { NextConfig } from 'next'

const config: NextConfig = {
  rewrites() {
    return [
      { source: '/api/v1/:path*', destination: 'http://127.0.0.1:3200/api/v1/:path*' },
    ]
  },
}

export default config
