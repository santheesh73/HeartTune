import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { getArtworkCandidates } from '../lib/utils/artwork'
import type { Album } from '../types'
import ArtworkImage from './ArtworkImage'

interface AlbumCardProps {
  album: Album
  index?: number
  onOpen?: () => void
}

export default function AlbumCard({ album, index = 0, onOpen }: AlbumCardProps) {
  const images = getArtworkCandidates(album.image, '500x500')

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.05 }}
      whileHover={{ y: -6 }}
    >
      <Link to={`/album/${album.id}`} onClick={onOpen} className="album-card">
        <div className="album-card-image-wrap">
          <ArtworkImage
            src={images[0]}
            fallbackSrcs={images.slice(1)}
            alt={album.name || 'Album'}
            className="album-card-image"
            sizes="(max-width: 640px) 30vw, (max-width: 1100px) 25vw, 220px"
            loading={index < 4 ? 'eager' : 'lazy'}
          />
        </div>
        <h3 className="album-card-title">{album.name || 'Untitled Album'}</h3>
        <p className="album-card-artist">
          {(() => {
            const artist = (() => {
              if (Array.isArray(album.artists?.primary)) {
                return album.artists.primary
                  .map((a) => (typeof a === 'string' ? a : a?.name || ''))
                  .filter(Boolean)
                  .join(', ')
              }
              const raw = album as unknown as Record<string, unknown>
              if (typeof raw.artists === 'string') return raw.artists
              if (typeof raw.artist === 'string') return raw.artist
              return ''
            })()
            const yearStr = album.year ? `${album.year}` : ''
            if (yearStr && artist) return `${yearStr} • ${artist}`
            return artist || yearStr || 'Album'
          })()}
        </p>
      </Link>
    </motion.div>
  )
}
