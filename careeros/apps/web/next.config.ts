import type { NextConfig } from 'next';

// The browser only ever talks to this origin. /api/* is proxied to the NestJS server, so auth
// cookies are first-party and no CORS is involved.
const api = process.env.API_INTERNAL_URL || 'http://localhost:4000';

const config: NextConfig = {
  output: 'standalone',
  transpilePackages: ['@careeros/shared'],
  poweredByHeader: false,
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${api}/api/:path*` }];
  },
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      ],
    }];
  },
};

export default config;
