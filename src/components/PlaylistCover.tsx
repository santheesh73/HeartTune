import React from 'react'
import { ListMusic } from 'lucide-react'
import ArtworkImage from './ArtworkImage'

interface PlaylistCoverProps {
  name: string
  coverImage?: string | null
  coverImages?: string[]
  className?: string
  sizes?: string
  fallbackIconSize?: number
}

export default function PlaylistCover({
  name,
  coverImage,
  coverImages,
  className = 'album-card-image',
  sizes = '(max-width: 640px) 130px, 175px',
  fallbackIconSize = 40,
}: PlaylistCoverProps) {
  // If we have 4 or more distinct song artworks, render a 2x2 grid collage
  if (coverImages && coverImages.length >= 4) {
    return (
      <div className={`playlist-cover-grid ${className}`}>
        {coverImages.slice(0, 4).map((img, i) => (
          <ArtworkImage
            key={i}
            src={img}
            alt={`${name} cover ${i + 1}`}
            className="playlist-cover-grid-item"
            sizes="100px"
          />
        ))}
      </div>
    )
  }

  // If we have a single cover image (either explicitly uploaded or derived from the first song in the playlist)
  if (coverImage) {
    return (
      <ArtworkImage
        src={coverImage}
        alt={name}
        className={className}
        sizes={sizes}
      />
    )
  }

  // Fallback placeholder when the playlist has 0 songs and no cover image
  return (
    <div
      className={`${className} flex items-center justify-center`}
      style={{ background: 'var(--bg-elevated)' }}
    >
      <ListMusic size={fallbackIconSize} style={{ color: 'var(--text-muted)' }} />
    </div>
  )
}
