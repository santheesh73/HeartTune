import React from 'react'
import { motion } from 'framer-motion'
import { Play, Sparkles, Flame, Heart, Moon, Dumbbell, PartyPopper } from 'lucide-react'
import { useLanguage } from '../context/LanguageContext'
import { useGenericSections } from '../hooks/useGenericSections'
import { usePlayer } from '../context/PlayerContext'

interface VibeCardConfig {
  id: string
  title: string
  description: string
  gradient: string
  icon: React.ReactNode
  sectionId: string
}

const VIBE_CARDS: VibeCardConfig[] = [
  {
    id: 'melody',
    title: 'Soulful Melodies',
    description: 'Calm acoustics & timeless harmonies',
    gradient: 'from-violet-900/60 via-purple-900/40 to-neutral-900/90',
    icon: <Sparkles size={22} className="text-violet-400" />,
    sectionId: 'melody',
  },
  {
    id: 'mass_kuthu',
    title: 'Mass Energy & Beats',
    description: 'Electrifying rhythms & folk beats',
    gradient: 'from-amber-900/60 via-red-900/40 to-neutral-900/90',
    icon: <Flame size={22} className="text-amber-400" />,
    sectionId: 'mass_kuthu',
  },
  {
    id: 'love',
    title: 'Romantic Hits',
    description: 'Heartfelt emotions & love ballads',
    gradient: 'from-rose-900/60 via-pink-900/40 to-neutral-900/90',
    icon: <Heart size={22} className="text-rose-400" />,
    sectionId: 'love',
  },
  {
    id: 'chill',
    title: 'Chill Vibes',
    description: 'Lofi relaxation & mellow ambient',
    gradient: 'from-teal-900/60 via-cyan-900/40 to-neutral-900/90',
    icon: <Moon size={22} className="text-teal-400" />,
    sectionId: 'chill',
  },
  {
    id: 'workout',
    title: 'Workout Fuel',
    description: 'High-tempo motivation for your gym grind',
    gradient: 'from-emerald-900/60 via-green-900/40 to-neutral-900/90',
    icon: <Dumbbell size={22} className="text-emerald-400" />,
    sectionId: 'workout',
  },
  {
    id: 'party',
    title: 'Party & Celebration',
    description: 'Club bangers & unstoppable dance tracks',
    gradient: 'from-fuchsia-900/60 via-indigo-900/40 to-neutral-900/90',
    icon: <PartyPopper size={22} className="text-fuchsia-400" />,
    sectionId: 'party',
  },
]

export default function HomeVibesGrid() {
  const { language } = useLanguage()
  const { data: genericSections = [] } = useGenericSections(language)
  const { playSong } = usePlayer()

  const handlePlayVibe = (vibe: VibeCardConfig) => {
    const matchedSection = genericSections.find((s) => s.id === vibe.sectionId)
    if (matchedSection && matchedSection.items.length > 0) {
      playSong(matchedSection.items[0], matchedSection.items)
    }
  }

  return (
    <section className="px-4 sm:px-6 mt-8 mb-6" aria-label="Explore by Vibe">
      <div className="flex items-center justify-between gap-4 mb-4">
        <div>
          <h2 className="text-lg sm:text-2xl font-bold tracking-tight text-white/90 drop-shadow-sm flex items-center gap-2">
            <span>Continue Your Vibe</span>
          </h2>
          <p className="text-xs sm:text-sm text-white/50 mt-0.5">
            Curated moodscapes crafted for your current headspace
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
        {VIBE_CARDS.map((vibe, idx) => (
          <motion.div
            key={vibe.id}
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: idx * 0.03 }}
            onClick={() => handlePlayVibe(vibe)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                handlePlayVibe(vibe)
              }
            }}
            className={`group relative overflow-hidden rounded-xl bg-gradient-to-br ${vibe.gradient} border border-white/10 hover:border-white/20 p-4 sm:p-5 flex flex-col justify-between min-h-[110px] sm:min-h-[125px] cursor-pointer shadow-md hover:shadow-xl transition-all duration-300 hover:-translate-y-1`}
          >
            {/* Top row with icon and floating play button */}
            <div className="flex items-start justify-between">
              <div className="p-2 rounded-lg bg-black/30 backdrop-blur border border-white/5">
                {vibe.icon}
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  handlePlayVibe(vibe)
                }}
                className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-white text-black shadow-lg flex items-center justify-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-all duration-200 hover:scale-105 active:scale-95"
                aria-label={`Play ${vibe.title}`}
              >
                <Play size={15} fill="currentColor" className="ml-0.5 text-black" />
              </button>
            </div>

            {/* Title & description */}
            <div className="mt-2">
              <h3 className="text-sm sm:text-base font-bold text-white tracking-tight group-hover:text-rose-300 transition-colors">
                {vibe.title}
              </h3>
              <p className="text-[11px] sm:text-xs text-white/60 line-clamp-1 mt-0.5">
                {vibe.description}
              </p>
            </div>
          </motion.div>
        ))}
      </div>
    </section>
  )
}
