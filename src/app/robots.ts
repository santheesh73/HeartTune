import type { MetadataRoute } from 'next'

export default function robots(): MetadataRoute.Robots {
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || 'https://hearttune.vercel.app').replace(/\/+$/, '')

  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: [
        '/api/',
        '/profile',
        '/settings',
        '/login',
        '/forgot-password',
        '/verify-email',
        '/sentry-example-page',
      ],
    },
    sitemap: `${siteUrl}/sitemap.xml`,
  }
}
