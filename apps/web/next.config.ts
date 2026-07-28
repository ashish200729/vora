import type { NextConfig } from 'next';

const apiUrl = process.env.VORA_SERVER_API_URL ?? 'http://127.0.0.1:4000';

const nextConfig: NextConfig = {
  output: 'standalone',
  // Allow both localhost and 127.0.0.1 during `next dev` (HMR / turbopack assets).
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
  async rewrites() {
    return [
      {
        source: '/api/v1/:path*',
        destination: `${apiUrl}/api/v1/:path*`,
      },
    ];
  },
};

export default nextConfig;
