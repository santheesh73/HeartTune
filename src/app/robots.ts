import type { MetadataRoute } from 'next'
import { getSiteUrl } from '../lib/siteUrl'

export default function robots(): MetadataRoute.Robots {
  const siteUrl = getSiteUrl()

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
      ],
    },
    sitemap: `${siteUrl}/sitemap.xml`,
  }
}
