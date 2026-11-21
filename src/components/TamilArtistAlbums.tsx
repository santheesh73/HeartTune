import { useState } from 'react'
import { Disc3 } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { searchAlbums } from '../api/saavn'
import type { Album } from '../types'
import AlbumCard from './AlbumCard'
import { readOfflineCache, writeOfflineCache } from '../utils/offlineCache'

const TAMIL_ARTISTS = [
  { id: 'hiphop-tamizha', name: 'Hiphop Tamizha', query: 'Hiphop Tamizha Tamil albums' },
  { id: 'anirudh', name: 'Anirudh', query: 'Anirudh Ravichander Tamil albums' },
  { id: 'gv-prakash', name: 'G.V. Prakash', query: 'G.V. Prakash Kumar Tamil albums' },
  { id: 'ar-rahman', name: 'A.R. Rahman', query: 'A.R. Rahman Tamil albums' },
  { id: 'ilaiyaraaja', name: 'Ilaiyaraaja', query: 'Ilaiyaraaja Tamil albums' },
]

export default function TamilArtistAlbums() {
  const [selectedId, setSelectedId] = useState(TAMIL_ARTISTS[0].id)
  const selected = TAMIL_ARTISTS.find((artist) => artist.id === selectedId) ?? TAMIL_ARTISTS[0]

  const { data: albums = [], isLoading: loading } = useQuery<Album[]>({
    queryKey: ['tamil-artist-albums', selected.id],
    queryFn: async () => {
      try {
        const data = await searchAlbums(selected.query, 1, 8)
        const nextAlbums = data.results || []
        writeOfflineCache(`hearttune-tamil-artist-albums:${selected.id}`, nextAlbums)
        return nextAlbums
      } catch {
        return readOfflineCache<Album[]>(`hearttune-tamil-artist-albums:${selected.id}`, [])
      }
    },
    initialData: () => readOfflineCache<Album[]>(`hearttune-tamil-artist-albums:${selected.id}`, []),
    staleTime: 15 * 60 * 1000,
    gcTime: 60 * 60 * 1000,
    refetchOnWindowFocus: false,
  })

  const offlineOnly = !loading && albums.length === 0

  return (
    <section className="section">
      <div className="section-header">
        <h2>
          <Disc3 size={22} /> Tamil Artist Albums
        </h2>
      </div>

      <div className="lyricist-chips">
        {TAMIL_ARTISTS.map((artist) => (
          <button
            key={artist.id}
            type="button"
            className={`lyricist-chip ${selected.id === artist.id ? 'active' : ''}`}
            onClick={() => setSelectedId(artist.id)}
          >
            {artist.name}
          </button>
        ))}
      </div>

      <p className="lyricist-subtitle">Albums and playlists featuring {selected.name}</p>

      {loading ? (
        <div className="flex overflow-x-auto gap-4 sm:gap-6 px-4 sm:px-6 pb-6 pt-2 hide-scrollbar">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="shrink-0 w-[110px] sm:w-[140px] md:w-[160px]">
              <div className="skeleton-card w-full aspect-square rounded-xl" />
            </div>
          ))}
        </div>
      ) : albums.length ? (
        <div 
          className="flex overflow-x-auto gap-4 sm:gap-6 px-4 sm:px-6 pb-6 pt-2 snap-x snap-mandatory hide-scrollbar"
          style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
        >
          {albums.map((album, index) => (
            <div key={`${album.id}-${index}`} className="snap-start shrink-0 w-[110px] sm:w-[140px] md:w-[160px]">
              <AlbumCard album={album} index={index} />
            </div>
          ))}
        </div>
      ) : offlineOnly ? (
        <p className="no-results">Connect online to load Tamil albums for {selected.name}.</p>
      ) : (
        <p className="no-results">No Tamil albums found for {selected.name}.</p>
      )}
    </section>
  )
}
