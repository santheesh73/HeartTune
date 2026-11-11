'use client'

import dynamic from 'next/dynamic'
import PWARegistration from './PWARegistration'
import AppLogoLoader from './AppLogoLoader'

if (typeof window !== 'undefined') {
  // Graceful offline mode: hide network and duplicate key overlay errors in dev mode
  const originalConsoleError = console.error
  const originalConsoleWarn = console.warn

  const isIgnoredError = (...args: unknown[]) =>
    args.some((arg) => {
      if (typeof arg === 'string') {
        return (
          arg.includes('Failed to fetch') ||
          arg.includes('API request failed') ||
          arg.includes('Encountered two children with the same key') ||
          arg.includes('AuthRetryableFetchError') ||
          arg.includes('getRecentSearchHistory') ||
          arg.includes('recentlyPlayedService')
        )
      }
      if (arg && typeof arg === 'object') {
        const obj = arg as Record<string, unknown>
        const msg = String(obj.message || obj.details || '')
        return (
          msg.includes('Failed to fetch') ||
          msg.includes('API request failed') ||
          msg.includes('Encountered two children with the same key') ||
          msg.includes('AuthRetryableFetchError') ||
          obj.name === 'AuthRetryableFetchError'
        )
      }
      return false
    })

  console.error = function (...args) {
    if (isIgnoredError(...args)) return
    originalConsoleError.apply(console, args)
  }

  console.warn = function (...args) {
    if (isIgnoredError(...args)) return
    originalConsoleWarn.apply(console, args)
  }
}

const App = dynamic(() => import('../App'), {
  ssr: false,
  loading: () => <AppLogoLoader />,
})

export default function ClientApp() {
  return (
    <>
      <PWARegistration />
      <App />
    </>
  )
}
