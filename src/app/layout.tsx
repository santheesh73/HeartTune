import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import '../index.css'

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://hearttune.vercel.app'),
  applicationName: 'HeartTune',
  title: 'HeartTune - Next-Generation Music Streaming',
  description: 'Feel the beat. Love the music. Stream high-fidelity music, curated playlists, and personalized recommendations with zero-latency playback.',
  // The static manifest lives in /public so browsers can discover install metadata.
  manifest: '/manifest.json',
  icons: {
    icon: [
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { url: '/favicon.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
    shortcut: ['/favicon.png'],
  },
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: '/',
    siteName: 'HeartTune',
    title: 'HeartTune - Next-Generation Music Streaming',
    description: 'Feel the beat. Love the music. Stream high-fidelity music, curated playlists, and personalized recommendations with zero-latency playback.',
    images: [
      {
        url: '/icons/icon-512.png',
        width: 512,
        height: 512,
        alt: 'HeartTune',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'HeartTune - Next-Generation Music Streaming',
    description: 'Feel the beat. Love the music. Stream high-fidelity music with zero-latency playback.',
    images: ['/icons/icon-512.png'],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'HeartTune',
  },
  other: {
    'mobile-web-app-capable': 'yes',
  },
}

export const viewport: Viewport = {
  themeColor: '#000000',
  colorScheme: 'dark',
  width: 'device-width',
  initialScale: 1,
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
