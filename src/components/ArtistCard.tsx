import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { getArtworkCandidates } from '../lib/utils/artwork'
import type { Artist } from '../types'
import ArtworkImage from './ArtworkImage'

interface ArtistCardProps {
  artist: Artist
  index?: number
  onOpen?: () => void
}

export default function ArtistCard({ artist, index = 0, onOpen }: ArtistCardProps) {
  const images = getArtworkCandidates(artist.image, '500x500')

  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.04 }}
      whileHover={{ y: -6 }}
    >
      <Link to={`/artist/${artist.id}`} onClick={onOpen} className="artist-card">
        <div className="artist-card-avatar-wrap">
          <ArtworkImage
            src={images[0]}
            fallbackSrcs={images.slice(1)}
            alt={artist.name}
            className="artist-card-avatar"
            sizes="(max-width: 640px) 36vw, (max-width: 1100px) 20vw, 180px"
            loading={index < 4 ? 'eager' : 'lazy'}
          />
        </div>
        <h3 className="artist-card-name">{artist.name}</h3>
        <p className="artist-card-role">{artist.role || 'Artist'}</p>
      </Link>
    </motion.div>
  )
}
