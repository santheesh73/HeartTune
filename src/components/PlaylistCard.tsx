import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { getArtworkCandidates } from '../lib/utils/artwork'
import type { Playlist, UserPlaylist } from '../types'
import PlaylistCover from './PlaylistCover'

interface PlaylistCardProps {
  playlist: Playlist | UserPlaylist
  index?: number
  onOpen?: () => void
}

export default function PlaylistCard({ playlist, index = 0, onOpen }: PlaylistCardProps) {
  const isUserPlaylist = 'user_id' in playlist
  const candidateImages =
    'image' in playlist && Array.isArray(playlist.image) && playlist.image.length > 0
      ? getArtworkCandidates(playlist.image, '500x500')
      : []

  const coverUrl =
    candidateImages[0] ||
    (isUserPlaylist ? (playlist as UserPlaylist).cover_image : '') ||
    '/images/default-album.svg'

  const userCoverImages = isUserPlaylist ? (playlist as UserPlaylist).cover_images : undefined

  const subtitle = playlist.songCount
    ? `${playlist.songCount} songs`
    : playlist.description
    ? playlist.description
    : 'Playlist'

  return (
    <motion.div
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.04 }}
      whileHover={{ y: -6 }}
    >
      <Link to={`/playlist/${playlist.id}`} onClick={onOpen} className="album-card playlist-card">
        <div className="album-card-image-wrap">
          <PlaylistCover
            name={playlist.name}
            coverImage={coverUrl}
            coverImages={userCoverImages}
            className="album-card-image"
            sizes="(max-width: 640px) 30vw, (max-width: 1100px) 25vw, 220px"
          />
        </div>
        <h3 className="album-card-title">{playlist.name}</h3>
        <p className="album-card-artist">{subtitle}</p>
      </Link>
    </motion.div>
  )
}
