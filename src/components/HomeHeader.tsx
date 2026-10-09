import React from 'react'
import { motion } from 'framer-motion'
import { Search } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { useIsMobile } from '../hooks/useIsMobile'
import LanguageChanger from './LanguageChanger'

export type HomeFilterCategory = 'all' | 'music' | 'playlists' | 'artists' | 'vibes'

interface HomeHeaderProps {
  selectedCategory: HomeFilterCategory
  onSelectCategory: (category: HomeFilterCategory) => void
}

const CATEGORY_TABS: Array<{ id: HomeFilterCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'music', label: 'Music' },
  { id: 'playlists', label: 'Playlists' },
  { id: 'artists', label: 'Artists' },
  { id: 'vibes', label: 'Vibes' },
]

export default function HomeHeader({ selectedCategory, onSelectCategory }: HomeHeaderProps) {
  const { user } = useAuth()
  const isMobile = useIsMobile()
  const navigate = useNavigate()

  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
  const firstName = user?.name?.split(' ')[0]
  const greetingLine = firstName ? `${greeting}, ${firstName}` : greeting

  return (
    <motion.header
      className="page-header hero-header flex flex-col gap-4 mb-4 sm:mb-6"
      initial={{ opacity: 0, y: -15 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
    >
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl sm:text-2xl md:text-3xl font-extrabold tracking-tight text-white flex items-center gap-2">
            <span>{greetingLine}</span>
            <span role="img" aria-label="waving hand">
              {'\u{1F44B}'}
            </span>
          </h1>
          <p className="text-xs sm:text-sm text-white/50 mt-0.5">
            Discover music that moves your heart
          </p>
        </div>

        {!isMobile && (
          <div className="flex items-center gap-3 shrink-0">
            {/* Search Bar Shortcut */}
            <button
              type="button"
              onClick={() => navigate('/search')}
              className="hidden lg:flex items-center gap-2.5 px-4 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 text-white/60 hover:text-white text-xs font-medium transition-all shadow-sm cursor-pointer"
            >
              <Search size={14} />
              <span>Search songs, artists...</span>
              <kbd className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-white/50 font-mono">
                /
              </kbd>
            </button>

            <div className="shrink-0 hero-desktop-language-selector">
              <LanguageChanger />
            </div>
          </div>
        )}
      </div>

      {/* Filter Tabs / Discovery Categories */}
      <div className="flex items-center gap-2 overflow-x-auto hide-scrollbar py-1">
        {CATEGORY_TABS.map((tab) => {
          const isActive = selectedCategory === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectCategory(tab.id)}
              className={`px-4 py-1.5 rounded-full text-xs sm:text-sm font-semibold transition-all shrink-0 cursor-pointer ${
                isActive
                  ? 'bg-rose-600 text-white shadow-md shadow-rose-600/30 ring-1 ring-rose-500'
                  : 'bg-white/[0.05] hover:bg-white/[0.1] text-white/70 hover:text-white border border-white/5'
              }`}
            >
              {tab.label}
            </button>
          )
        })}
      </div>
    </motion.header>
  )
}
