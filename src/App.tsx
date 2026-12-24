'use client'

import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { Fragment, useEffect, useLayoutEffect, useState } from 'react'
import { AuthProvider } from './context/AuthContext'
import { PlayerProvider, usePlayer } from './context/PlayerContext'
import { ExperienceProvider } from './context/ExperienceContext'
import { LibraryProvider } from './context/LibraryContext'
import { LanguageProvider } from './context/LanguageContext'
import { ThemeProvider } from './context/ThemeContext'
import { NetworkProvider } from './context/NetworkContext'
import { QueryClient, QueryClientProvider, dehydrate, hydrate } from '@tanstack/react-query'
import Layout from './components/Layout'
import Login from './views/Login'
import AlbumPage from './views/Album'
import Profile from './views/Profile'
import Settings from './views/Settings'
import ForgotPassword from './views/ForgotPassword'
import ResetPassword from './views/ResetPassword'
import VerifyEmail from './views/VerifyEmail'
import PlaylistDetail from './views/PlaylistDetail'
import ArtistPage from './views/Artist'
import ImportPlaylist from './views/ImportPlaylist'
import { useAuth } from './hooks/useAuth'
import AppLogoLoader from './components/AppLogoLoader'
import { bootstrapApplication } from './services/bootstrap/appBootstrap'
import { smartMixEngine } from './services/smartmix/smartMixEngine'
import { QUERY_CACHE_KEY, removeUnscopedUserData } from './utils/userScope'
import { getReturnPath } from './utils/returnPath'

function PlayerRouteRedirect() {
  const { setIsPlayerExpanded } = usePlayer()
  useEffect(() => {
    setIsPlayerExpanded(true)
  }, [setIsPlayerExpanded])
  return <Navigate to="/" replace />
}

function ProtectedPage({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, loading } = useAuth()
  const location = useLocation()

  if (loading) {
    return <AppLogoLoader />
  }

  return isAuthenticated ? (
    <>{children}</>
  ) : (
    <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  )
}

function PublicOnlyPage({ children }: { children: React.ReactNode }) {
  const { isAuthenticated } = useAuth()
  const location = useLocation()

  return isAuthenticated ? <Navigate to={getReturnPath(location)} replace /> : <>{children}</>
}

function isPasswordRecoveryUrl() {
  if (typeof window === 'undefined') return false

  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''))
  const params = new URLSearchParams(window.location.search)
  const type = hash.get('type') || params.get('type')

  return (
    type === 'recovery' ||
    Boolean(hash.get('access_token') && hash.get('refresh_token')) ||
    Boolean(params.get('token_hash') && type === 'recovery')
  )
}

function AppRoutes() {
  const location = useLocation()
  const shouldShowResetPassword =
    location.pathname === '/' && isPasswordRecoveryUrl()

  if (shouldShowResetPassword) {
    return (
      <Navigate
        to={{
          pathname: '/reset-password',
          search: location.search,
          hash: location.hash,
        }}
        replace
      />
    )
  }

  return (
    <Routes>
      <Route
        path="/login"
        element={
          <PublicOnlyPage>
            <Login />
          </PublicOnlyPage>
        }
      />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/verify-email" element={<VerifyEmail />} />
      <Route
        element={
          <ProtectedPage>
            <Layout />
          </ProtectedPage>
        }
      >
        <Route path="/" element={null} />
        <Route path="/top-picks" element={null} />
        <Route path="/search" element={null} />
        <Route path="/library" element={null} />
        <Route path="/liked" element={null} />
        <Route path="/downloads" element={null} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/playlists" element={<Navigate to="/library" replace />} />
        <Route path="/playlist/:id" element={<PlaylistDetail />} />
        <Route path="/album/:id" element={<AlbumPage />} />
        <Route path="/artist/:id" element={<ArtistPage />} />
        <Route path="/import" element={<ImportPlaylist />} />
        <Route path="/share" element={<ImportPlaylist />} />
        <Route path="/player" element={<PlayerRouteRedirect />} />
      </Route>
      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  )
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000, // 5 minutes
      gcTime: 30 * 60 * 1000, // 30 minutes
      refetchOnWindowFocus: false,
      networkMode: 'offlineFirst',
      retry: (failureCount) => {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          return false
        }
        return failureCount < 1
      },
    },
  },
})

/**
 * Everything below belongs to one user. When the user changes, all of it is taken down (which
 * stops the music), the shared caches are emptied, and it starts again with the new user's data.
 */
function UserScope({ children }: { children: React.ReactNode }) {
  const { user } = useAuth()
  const userId = user?.id ?? null
  const [scope, setScope] = useState(userId)

  useLayoutEffect(() => {
    if (scope === userId) return
    queryClient.clear()
    smartMixEngine.resetSession()
    try {
      localStorage.removeItem(QUERY_CACHE_KEY)
    } catch {
      // Storage is blocked, so nothing was saved there either.
    }
    setScope(userId)
  }, [scope, userId])

  return scope === userId ? <Fragment key={scope}>{children}</Fragment> : null
}

export default function App() {
  useEffect(() => {
    if (typeof window === 'undefined') return

    removeUnscopedUserData()
    void bootstrapApplication()

    // Modern Chromium PWA Launch Handler: Handle launch params without interrupting audio
    if ('launchQueue' in window && 'setConsumer' in (window as unknown as { launchQueue: { setConsumer: (cb: (params: { targetURL?: string }) => void) => void } }).launchQueue) {
      try {
        (window as unknown as { launchQueue: { setConsumer: (cb: (params: { targetURL?: string }) => void) => void } }).launchQueue.setConsumer((launchParams) => {
          if (!launchParams?.targetURL) return
          try {
            const target = new URL(launchParams.targetURL, window.location.origin)
            if (target.pathname === '/player') {
              window.postMessage({ type: 'OPEN_PLAYER' }, window.location.origin)
            }
          } catch {
            // Ignore parse errors
          }
        })
      } catch {
        // Ignore launchQueue setup errors
      }
    }

    // Hydrate cache on startup (prune oversized cache if present to recover quota)
    try {
      const savedCache = localStorage.getItem(QUERY_CACHE_KEY)
      if (savedCache) {
        if (savedCache.length > 500 * 1024) {
          localStorage.removeItem(QUERY_CACHE_KEY)
        } else {
          hydrate(queryClient, JSON.parse(savedCache))
        }
      }
    } catch (err) {
      console.warn('Failed to hydrate query cache', err)
      try {
        localStorage.removeItem(QUERY_CACHE_KEY)
      } catch {
        // Silently ignore storage errors during cache reset
      }
    }

    // Subscribe to query cache changes to persist small, non-heavy queries safely
    let timeout: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = queryClient.getQueryCache().subscribe(() => {
      clearTimeout(timeout)
      timeout = setTimeout(() => {
        try {
          const dehydrated = dehydrate(queryClient, {
            shouldDehydrateQuery: (query) => {
              const key = String(query.queryKey[0] || '')
              const skippedKeys = ['search', 'song', 'songs', 'album', 'artist', 'stream', 'lyrics', 'trending', 'top-picks']
              if (skippedKeys.includes(key)) {
                return false
              }
              return query.state.status === 'success'
            },
          })
          const serialized = JSON.stringify(dehydrated)
          // Ensure it stays small (max 200KB)
          if (serialized.length < 200 * 1024) {
            localStorage.setItem(QUERY_CACHE_KEY, serialized)
          }
        } catch {
          // If storage quota exceeded, clear the query cache to protect critical app storage
          try {
            localStorage.removeItem(QUERY_CACHE_KEY)
          } catch {
            // Silently ignore storage errors during cache reset
          }
        }
      }, 1000)
    })

    return () => {
      clearTimeout(timeout)
      unsubscribe()
    }
  }, [])

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <NetworkProvider>
          <ThemeProvider>
            <AuthProvider>
              <LanguageProvider>
                <UserScope>
                  <LibraryProvider>
                    <PlayerProvider>
                      <ExperienceProvider>
                        <AppRoutes />
                      </ExperienceProvider>
                    </PlayerProvider>
                  </LibraryProvider>
                </UserScope>
              </LanguageProvider>
            </AuthProvider>
          </ThemeProvider>
        </NetworkProvider>
      </BrowserRouter>
    </QueryClientProvider>
  )
}
