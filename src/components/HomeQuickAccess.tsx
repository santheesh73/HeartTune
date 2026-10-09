import React, { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { Heart, Play, Pause, Disc3, Radio, Sparkles } from 'lucide-react'
import { useLibrary } from '../context/LibraryContext'
import { usePlaylists } from '../hooks/usePlaylists'
import { useRecentlyPlayed } from '../hooks/useRecentlyPlayed'
import { usePlayer } from '../context/PlayerContext'
import { getArtworkCandidates } from '../lib/utils/artwork'
import ArtworkImage from './ArtworkImage'
import PlaylistCover from './PlaylistCover'
import type { Song } from '../types'

interface QuickAccessItem {
  id: string
  title: string
  subtitle: string
  type: 'liked' | 'playlist' | 'song' | 'curated'
  imageUrl?: string
  imageCandidates?: string[]
  playlistId?: string
  song?: Song
  songQueue?: Song[]
  icon?: React.ReactNode
  gradient?: string
  targetRoute?: string
}

export default function HomeQuickAccess() {
  const navigate = useNavigate()
  const { likedSongs } = useLibrary()
  const { playlists } = usePlaylists()
  const { recentlyPlayed } = useRecentlyPlayed(6)
  const { currentSong, isPlaying, playSong, togglePlay } = usePlayer()

  const items = useMemo<QuickAccessItem[]>(() => {
    const list: QuickAccessItem[] = []

    // 1. Liked Songs is always the primary anchor
    list.push({
      id: 'quick-liked-songs',
      title: 'Liked Songs',
      subtitle: `${likedSongs.length} favorite ${likedSongs.length === 1 ? 'track' : 'tracks'}`,
      type: 'liked',
      gradient: 'from-rose-600 via-rose-500 to-indigo-700',
      targetRoute: '/liked',
      song: likedSongs[0],
      songQueue: likedSongs,
      icon: <Heart size={20} className="text-white fill-white" />,
    })

    // 2. User Playlists (up to 2)
    playlists.slice(0, 2).forEach((pl) => {
      const coverUrl = pl.cover_image || ''
      list.push({
        id: `quick-playlist-${pl.id}`,
        title: pl.name,
        subtitle: `${pl.songCount || 0} songs`,
        type: 'playlist',
        playlistId: pl.id,
        imageUrl: coverUrl,
        targetRoute: `/playlist/${pl.id}`,
      })
    })

    // 3. Recently Played Tracks
    const uniqueRecentSongs: Song[] = []
    const seenSongIds = new Set<string>()

    for (const entry of recentlyPlayed) {
      if (entry.song && !seenSongIds.has(entry.song.id)) {
        seenSongIds.add(entry.song.id)
        uniqueRecentSongs.push(entry.song)
      }
    }

    uniqueRecentSongs.slice(0, 4).forEach((song) => {
      if (list.length >= 6) return
      const candidateImages = getArtworkCandidates(song.image, '150x150')
      const primaryArtist = song.artists?.primary?.[0]?.name || song.album?.name || 'Track'
      list.push({
        id: `quick-song-${song.id}`,
        title: song.name,
        subtitle: primaryArtist,
        type: 'song',
        imageUrl: candidateImages[0],
        imageCandidates: candidateImages.slice(1),
        song,
        songQueue: [song],
      })
    })

    // 4. Fallback curated hubs if user has fewer than 6 items
    const fallbacks: QuickAccessItem[] = [
      {
        id: 'quick-curated-trending',
        title: 'Trending Chartbusters',
        subtitle: 'Today\'s top hits',
        type: 'curated',
        gradient: 'from-amber-600 via-rose-600 to-purple-800',
        targetRoute: '/top-picks',
        icon: <Sparkles size={20} className="text-white" />,
      },
      {
        id: 'quick-curated-melodies',
        title: 'Soulful Melodies',
        subtitle: 'Pure acoustics & vibes',
        type: 'curated',
        gradient: 'from-purple-700 via-violet-600 to-pink-600',
        targetRoute: '/search?q=melody',
        icon: <Disc3 size={20} className="text-white" />,
      },
      {
        id: 'quick-curated-radio',
        title: 'HeartTune Radio',
        subtitle: 'Endless recommended mix',
        type: 'curated',
        gradient: 'from-emerald-600 via-teal-600 to-cyan-700',
        targetRoute: '/library',
        icon: <Radio size={20} className="text-white" />,
      },
    ]

    for (const fb of fallbacks) {
      if (list.length >= 6) break
      list.push(fb)
    }

    return list.slice(0, 6)
  }, [likedSongs, playlists, recentlyPlayed])

  const handleCardClick = (item: QuickAccessItem) => {
    if (item.targetRoute) {
      navigate(item.targetRoute)
      return
    }

    if (item.song) {
      if (currentSong?.id === item.song.id) {
        togglePlay()
      } else {
        playSong(item.song, item.songQueue || [item.song])
      }
    }
  }

  const handlePlayButtonClick = (e: React.MouseEvent, item: QuickAccessItem) => {
    e.stopPropagation()

    if (item.type === 'liked') {
      if (likedSongs.length > 0) {
        if (currentSong && likedSongs.some((s) => s.id === currentSong.id)) {
          togglePlay()
        } else {
          playSong(likedSongs[0], likedSongs)
        }
      } else {
        navigate('/liked')
      }
      return
    }

    if (item.song) {
      if (currentSong?.id === item.song.id) {
        togglePlay()
      } else {
        playSong(item.song, item.songQueue || [item.song])
      }
      return
    }

    if (item.targetRoute) {
      navigate(item.targetRoute)
    }
  }

  return (
    <section className="px-4 sm:px-6 mb-6" aria-label="Quick Access">
      <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5 sm:gap-3.5">
        {items.map((item) => {
          const isItemActive =
            (item.song && currentSong?.id === item.song.id) ||
            (item.type === 'liked' && currentSong && likedSongs.some((s) => s.id === currentSong.id))
          const isItemPlaying = isItemActive && isPlaying

          return (
            <div
              key={item.id}
              role="button"
              tabIndex={0}
              onClick={() => handleCardClick(item)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  handleCardClick(item)
                }
              }}
              className="group relative flex items-center gap-3 overflow-hidden rounded-xl bg-white/[0.04] hover:bg-white/[0.1] active:bg-white/[0.14] border border-white/[0.05] hover:border-white/10 transition-all duration-200 cursor-pointer pr-3 focus:outline-none focus:ring-2 focus:ring-rose-500/40 shadow-sm"
            >
              {/* Thumbnail Artwork / Gradient Icon */}
              <div className="relative h-12 w-12 sm:h-14 sm:w-14 shrink-0 overflow-hidden bg-neutral-900">
                {item.gradient ? (
                  <div
                    className={`w-full h-full bg-gradient-to-br ${item.gradient} flex items-center justify-center shadow-inner`}
                  >
                    {item.icon}
                  </div>
                ) : item.type === 'playlist' ? (
                  <PlaylistCover
                    name={item.title}
                    coverImage={item.imageUrl}
                    className="w-full h-full object-cover"
                  />
                ) : item.imageUrl ? (
                  <ArtworkImage
                    src={item.imageUrl}
                    fallbackSrcs={item.imageCandidates}
                    alt={item.title}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full bg-neutral-800 flex items-center justify-center text-white/40">
                    <Disc3 size={20} />
                  </div>
                )}
              </div>

              {/* Title & Metadata */}
              <div className="min-w-0 flex-1 py-1">
                <p
                  className={`truncate text-xs sm:text-sm font-semibold transition-colors ${
                    isItemActive ? 'text-rose-400' : 'text-white/90 group-hover:text-white'
                  }`}
                >
                  {item.title}
                </p>
                <p className="truncate text-[10px] sm:text-xs text-white/50">{item.subtitle}</p>
              </div>

              {/* Instant Action Button */}
              <button
                type="button"
                onClick={(e) => handlePlayButtonClick(e, item)}
                aria-label={`Play ${item.title}`}
                className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-rose-600 hover:bg-rose-500 text-white shadow-lg flex items-center justify-center shrink-0 transition-all duration-200 hover:scale-105 active:scale-95 ${
                  isItemPlaying
                    ? 'opacity-100 scale-100'
                    : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 scale-90 group-hover:scale-100'
                }`}
              >
                {isItemPlaying ? (
                  <Pause size={15} fill="currentColor" />
                ) : (
                  <Play size={15} fill="currentColor" className="ml-0.5" />
                )}
              </button>
            </div>
          )
        })}
      </div>
    </section>
  )
}
