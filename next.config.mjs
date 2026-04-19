/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
      },
    ],
  },
  async rewrites() {
    return [
      {
        source: '/extracted/:documentId/images/:path*',
        destination: '/api/extracted/:documentId/images/:path*',
      },
    ]
  },
}

export default nextConfig
