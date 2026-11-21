import * as Sentry from '@sentry/nextjs'

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN

function readSampleRate(value: string | undefined, fallback: number) {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : fallback
}

const isLocalhost =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1' ||
    window.location.hostname.endsWith('.local'))

const isDev = process.env.NODE_ENV === 'development' || isLocalhost

Sentry.init({
  dsn,
  enabled: Boolean(dsn) && (!isDev || process.env.NEXT_PUBLIC_SENTRY_FORCE_DEV === 'true'),
  environment: process.env.NEXT_PUBLIC_APP_ENV || process.env.NODE_ENV,
  tracesSampleRate: isDev ? 0 : readSampleRate(process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE, 0.1),
  replaysSessionSampleRate: isDev ? 0 : readSampleRate(process.env.NEXT_PUBLIC_SENTRY_REPLAY_SAMPLE_RATE, 0.05),
  replaysOnErrorSampleRate: isDev ? 0 : 1,
  integrations: [
    Sentry.replayIntegration({
      maskAllText: true,
      blockAllMedia: false,
    }),
  ],
  enableLogs: process.env.NEXT_PUBLIC_SENTRY_ENABLE_LOGS === 'true',
  sendDefaultPii: process.env.NEXT_PUBLIC_SENTRY_SEND_DEFAULT_PII === 'true',
})

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart
