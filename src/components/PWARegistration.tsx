'use client'

import { useEffect } from 'react'

export default function PWARegistration() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) {
      return
    }

    const isLocalhostDev =
      process.env.NODE_ENV !== 'production' &&
      typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')

    const isStandalone =
      (typeof window !== 'undefined' &&
        (window.matchMedia('(display-mode: standalone)').matches ||
          Boolean((window.navigator as unknown as { standalone?: boolean }).standalone))) ??
      false

    if (isLocalhostDev && !isStandalone) {
      // Production service workers can keep controlling localhost during desktop dev.
      // Remove them and their old image fallbacks only when on localhost dev.
      void (async () => {
        const registrations = await navigator.serviceWorker.getRegistrations()
        const removedWorkers = registrations.length > 0
        await Promise.all(registrations.map((registration) => registration.unregister()))

        let removedImageCache = false
        if ('caches' in window) {
          const cacheKeys = await caches.keys()
          const imageCacheKeys = cacheKeys.filter((key) => key.startsWith('hearttune-images-'))
          removedImageCache = imageCacheKeys.length > 0
          await Promise.all(imageCacheKeys.map((key) => caches.delete(key)))
        }

        const reloadKey = 'hearttune-dev-service-worker-cleanup'
        if ((removedWorkers || removedImageCache) && !sessionStorage.getItem(reloadKey)) {
          sessionStorage.setItem(reloadKey, 'done')
          window.location.reload()
        }
      })()
      return
    }

    let cancelled = false
    let visibilityHandler: (() => void) | null = null
    let onlineHandler: (() => void) | null = null
    let refreshing = false

    let isFirstInstall = !navigator.serviceWorker.controller
    let reloadTimer: ReturnType<typeof setInterval> | undefined

    const handleControllerChange = () => {
      // The page is already current when the first worker takes over.
      if (isFirstInstall) {
        isFirstInstall = false
        return
      }
      if (refreshing) return
      refreshing = true

      // Apply an update without cutting off the song that is playing.
      const reloadWhenIdle = () => {
        if (navigator.mediaSession?.playbackState === 'playing') return
        clearInterval(reloadTimer)
        window.location.reload()
      }
      reloadTimer = setInterval(reloadWhenIdle, 5000)
      reloadWhenIdle()
    }
    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange)

    // Register the service worker in production so browsers can cache assets and pages.
    const registerServiceWorker = async () => {
      try {
        const registration = await navigator.serviceWorker.register('/service-worker.js', {
          scope: '/',
          updateViaCache: 'none',
        })

        // If an updated worker is already waiting, prompt it to skip waiting immediately
        if (registration.waiting) {
          registration.waiting.postMessage({ type: 'SKIP_WAITING' })
        }

        registration.addEventListener('updatefound', () => {
          const installingWorker = registration.installing
          if (installingWorker) {
            installingWorker.addEventListener('statechange', () => {
              if (installingWorker.state === 'installed' && navigator.serviceWorker.controller) {
                // New worker available: activate it immediately
                installingWorker.postMessage({ type: 'SKIP_WAITING' })
              }
            })
          }
        })

        const triggerUpdate = () => {
          if (!cancelled) {
            void registration.update()
          }
        }

        visibilityHandler = () => {
          if (document.visibilityState === 'visible') {
            triggerUpdate()
          }
        }
        onlineHandler = () => triggerUpdate()

        document.addEventListener('visibilitychange', visibilityHandler)
        window.addEventListener('online', onlineHandler)
        triggerUpdate()
      } catch (error) {
        console.error('Service worker registration failed:', error)
      }
    }

    void registerServiceWorker()

    return () => {
      cancelled = true
      clearInterval(reloadTimer)
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange)
      if (visibilityHandler) {
        document.removeEventListener('visibilitychange', visibilityHandler)
      }
      if (onlineHandler) {
        window.removeEventListener('online', onlineHandler)
      }
    }
  }, [])

  return null
}
