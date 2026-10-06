import { useEffect, useState, useRef, useLayoutEffect } from 'react'
import { Outlet, Link, useLocation } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import Sidebar from './Sidebar'
import PlayerBar from './PlayerBar'
import InstallButton from './InstallButton'
import MobileBottomNav from './MobileBottomNav'
import { useAuth } from '../hooks/useAuth'
import { usePlayer } from '../context/PlayerContext'
import { useLanguage } from '../context/LanguageContext'
import { useIsMobile } from '../hooks/useIsMobile'
import LanguageChanger from './LanguageChanger'
import ErrorBoundary from './ErrorBoundary'
import QueueConfirmationToast from './QueueConfirmationToast'
import DownloadDestinationModal from './DownloadDestinationModal'
import { useLibrary } from '../context/LibraryContext'
import { HomeDeduplicationProvider } from '../context/HomeDeduplicationContext'
import { getGenericSections } from '../services/recommendationService'

import Home from '../views/Home'
import Search from '../views/Search'
import Library from '../views/Library'
import LikedSongs from '../views/LikedSongs'
import Downloads from '../views/Downloads'
import TopPicks from '../views/TopPicks'

import { performanceTracker } from '../utils/performanceMetrics'

const CORE_ROUTES = new Set(['/', '/search', '/library', '/liked', '/downloads', '/top-picks'])

export default function Layout() {
  const isMobile = useIsMobile()
  const location = useLocation()
  const { user } = useAuth()
  const { currentSong } = usePlayer()
  const { language } = useLanguage()
  const queryClient = useQueryClient()
  const { activeChooserSong, closeDownloadChooser } = useLibrary()
  const [navOpen, setNavOpen] = useState(false)

  const isCoreRoute = CORE_ROUTES.has(location.pathname)

  // Pre-mount all core tabs in persistent containers so switching is 0ms instant with zero remounts
  const [visitedTabs] = useState<Set<string>>(() => new Set(CORE_ROUTES))

  const prevPathRef = useRef(location.pathname)
  useEffect(() => {
    if (prevPathRef.current !== location.pathname) {
      performanceTracker.endRouteTransition(prevPathRef.current, location.pathname)
      prevPathRef.current = location.pathname
    }
  }, [location.pathname])

  // Scroll position tracking & restoration per route
  const mainContentRef = useRef<HTMLElement>(null)
  const scrollPositions = useRef<Map<string, number>>(new Map())

  useEffect(() => {
    const mainEl = mainContentRef.current
    if (!mainEl) return

    const onScroll = () => {
      scrollPositions.current.set(location.pathname, mainEl.scrollTop)
    }

    mainEl.addEventListener('scroll', onScroll, { passive: true })
    return () => mainEl.removeEventListener('scroll', onScroll)
  }, [location.pathname])

  useLayoutEffect(() => {
    const mainEl = mainContentRef.current
    if (!mainEl) return

    const savedScroll = scrollPositions.current.get(location.pathname) ?? 0
    mainEl.scrollTop = savedScroll

    const rafId = requestAnimationFrame(() => {
      if (mainContentRef.current) {
        mainContentRef.current.scrollTop = savedScroll
      }
    })
    return () => cancelAnimationFrame(rafId)
  }, [location.pathname])

  // Background prefetching of likely-needed subsequent data after initial startup
  useEffect(() => {
    const timer = setTimeout(() => {
      void queryClient.prefetchQuery({
        queryKey: ['generic-sections', language],
        queryFn: () => getGenericSections(language),
        staleTime: 15 * 60 * 1000,
      })
    }, 2000)

    return () => clearTimeout(timer)
  }, [queryClient, language])

  useEffect(() => {
    const closeOnDesktop = () => {
      if (window.innerWidth > 900) setNavOpen(false)
    }

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNavOpen(false)
    }

    window.addEventListener('resize', closeOnDesktop)
    window.addEventListener('keydown', closeOnEscape)

    return () => {
      window.removeEventListener('resize', closeOnDesktop)
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [])

  useEffect(() => {
    document.body.style.overflow = navOpen ? 'hidden' : ''
    return () => {
      document.body.style.overflow = ''
    }
  }, [navOpen])

  return (
    <div className={`app-layout ${isMobile ? 'mobile-shell' : ''} ${currentSong ? 'mobile-player-active' : ''}`}>
      <header className="mobile-topbar">
        <Link to="/" className="mobile-topbar-brand" aria-label="Go to home page">
          <img src="/favicon.png" alt="HeartTune logo" className="mobile-brand-icon" />
          <div className="mobile-topbar-copy">
            <span className="mobile-topbar-kicker">Music streaming</span>
            <strong>HeartTune</strong>
          </div>
        </Link>
        <div className="mobile-topbar-actions">
          {isMobile ? (
            <div className="mobile-topbar-user-actions">
              <LanguageChanger className="mobile-topbar-language" />
              <Link to="/profile" className="mobile-profile-link" aria-label="Open profile">
                <img
                  src={user?.avatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${user?.name || 'HeartTune'}`}
                  alt={user?.name || 'Profile'}
                  className="mobile-profile-avatar"
                />
              </Link>
            </div>
          ) : (
            <InstallButton className="mobile-install-btn" compact />
          )}
        </div>
      </header>

      {!isMobile ? <Sidebar navOpen={navOpen} onNavigate={() => setNavOpen(false)} /> : null}
      {!isMobile && navOpen ? <button className="sidebar-backdrop" onClick={() => setNavOpen(false)} /> : null}

      <main className="main-content" ref={mainContentRef}>
        <HomeDeduplicationProvider>
          {/* Persistent Core Views */}
          {visitedTabs.has('/') && (
            <div
              className="persistent-tab-pane"
              style={{ display: location.pathname === '/' ? 'block' : 'none' }}
            >
              <Home />
            </div>
          )}

          {visitedTabs.has('/search') && (
            <div
              className="persistent-tab-pane"
              style={{ display: location.pathname === '/search' ? 'block' : 'none' }}
            >
              <Search />
            </div>
          )}

          {visitedTabs.has('/library') && (
            <div
              className="persistent-tab-pane"
              style={{ display: location.pathname === '/library' ? 'block' : 'none' }}
            >
              <Library />
            </div>
          )}

          {visitedTabs.has('/liked') && (
            <div
              className="persistent-tab-pane"
              style={{ display: location.pathname === '/liked' ? 'block' : 'none' }}
            >
              <LikedSongs />
            </div>
          )}

          {visitedTabs.has('/downloads') && (
            <div
              className="persistent-tab-pane"
              style={{ display: location.pathname === '/downloads' ? 'block' : 'none' }}
            >
              <Downloads />
            </div>
          )}

          {visitedTabs.has('/top-picks') && (
            <div
              className="persistent-tab-pane"
              style={{ display: location.pathname === '/top-picks' ? 'block' : 'none' }}
            >
              <TopPicks />
            </div>
          )}

          {/* Dynamic / Detail routes */}
          {!isCoreRoute && (
            <ErrorBoundary name="MainContent">
              <Outlet />
            </ErrorBoundary>
          )}
        </HomeDeduplicationProvider>
      </main>
      <PlayerBar />
      {isMobile ? <MobileBottomNav /> : null}
      <QueueConfirmationToast />
      <DownloadDestinationModal
        isOpen={Boolean(activeChooserSong)}
        onClose={closeDownloadChooser}
        song={activeChooserSong}
      />
    </div>
  )
}
