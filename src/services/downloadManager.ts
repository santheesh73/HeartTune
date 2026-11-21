import type { Song } from '../types'

export type DownloadDestination = 'app' | 'local'
export type DestinationStatus = 'none' | 'downloading' | 'completed' | 'failed'

export interface LocalDownloadedSongRecord {
  songId: string
  title: string
  artist: string
  album?: string
  filename: string
  fileSize: number
  mimeType: string
  downloadedAt: number
  duration?: number
  imageUrl?: string
  downloadUrl?: string
}

export interface SongDownloadState {
  songId: string
  appStatus: DestinationStatus
  localStatus: DestinationStatus
  progress?: number
  error?: string | null
}

const LOCAL_STORAGE_KEY = 'hearttune_local_downloads_v1'

export function getLocalDownloadRecords(): LocalDownloadedSongRecord[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    const deduped: LocalDownloadedSongRecord[] = []
    for (const item of parsed) {
      if (!item || !item.songId) continue
      const key = String(item.songId).trim()
      if (!seen.has(key)) {
        seen.add(key)
        deduped.push(item)
      }
    }
    return deduped
  } catch (err) {
    console.warn('Failed to parse local download records from localStorage', err)
    return []
  }
}

export function saveLocalDownloadRecord(record: LocalDownloadedSongRecord): void {
  if (typeof window === 'undefined') return
  try {
    const current = getLocalDownloadRecords()
    const next = current.filter((r) => r.songId !== record.songId)
    next.unshift(record)
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(next))
  } catch (err) {
    console.warn('Failed to persist local download record', err)
  }
}

export function removeLocalDownloadRecord(songId: string): void {
  if (typeof window === 'undefined') return
  try {
    const current = getLocalDownloadRecords()
    const next = current.filter((r) => r.songId !== songId)
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(next))
  } catch (err) {
    console.warn('Failed to remove local download record', err)
  }
}

export function isSongDownloadedLocally(songId: string): boolean {
  if (typeof window === 'undefined') return false
  const records = getLocalDownloadRecords()
  return records.some((r) => r.songId === songId)
}

/**
 * Inspect actual audio response / blob to determine the correct real extension
 */
export function determineAudioExtension(mimeType?: string, url?: string): string {
  const cleanMime = (mimeType || '').toLowerCase()
  const cleanUrl = (url || '').toLowerCase()

  if (cleanMime.includes('mp4') || cleanMime.includes('m4a') || cleanUrl.includes('.m4a') || cleanUrl.includes('.mp4')) {
    return 'm4a'
  }
  if (cleanMime.includes('mpeg') || cleanMime.includes('mp3') || cleanUrl.includes('.mp3')) {
    return 'mp3'
  }
  if (cleanMime.includes('ogg') || cleanUrl.includes('.ogg')) {
    return 'ogg'
  }
  if (cleanMime.includes('aac') || cleanUrl.includes('.aac')) {
    return 'aac'
  }
  if (cleanMime.includes('wav') || cleanUrl.includes('.wav')) {
    return 'wav'
  }
  if (cleanMime.includes('flac') || cleanUrl.includes('.flac')) {
    return 'flac'
  }
  return 'm4a'
}

function extractSongArtist(song?: Song | null): string {
  if (!song) return 'Unknown Artist'
  if (Array.isArray(song.artists?.primary) && song.artists.primary.length > 0) {
    const names = song.artists.primary
      .map((a) => (typeof a === 'string' ? a : a?.name || ''))
      .filter(Boolean)
      .join(', ')
    if (names) return names
  }
  const anySong = song as unknown as Record<string, unknown>
  if (typeof anySong.artists === 'string' && anySong.artists.trim()) {
    return anySong.artists.trim()
  }
  if (typeof anySong.artist === 'string' && anySong.artist.trim()) {
    return anySong.artist.trim()
  }
  if (typeof anySong.subtitle === 'string' && anySong.subtitle.trim()) {
    return anySong.subtitle.trim()
  }
  return 'Unknown Artist'
}

function sanitizeSegment(text: string): string {
  return Array.from(text)
    .filter((char) => char.charCodeAt(0) >= 32)
    .join('')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Generate a clean, sanitized local file name formatted as "Artist - Title.ext"
 */
export function generateLocalDownloadFilename(song: Song, extension: string): string {
  const artist = extractSongArtist(song) || 'Unknown Artist'
  const title = song.name || 'Unknown Track'

  const cleanArtist = sanitizeSegment(artist)
  const cleanTitle = sanitizeSegment(title)

  const base = `${cleanArtist} - ${cleanTitle}`.slice(0, 110).trim()
  return `${base || 'audio-track'}.${extension}`
}

interface FilePickerWindow extends Window {
  showSaveFilePicker?: (options: {
    suggestedName?: string
    types?: Array<{ description: string; accept: Record<string, string[]> }>
  }) => Promise<{
    createWritable: () => Promise<{
      write: (data: Blob) => Promise<void>
      close: () => Promise<void>
    }>
  }>
}

/**
 * Saves the given audio blob to the user's device using native browser download capabilities
 */
export async function saveAudioBlobToDevice(blob: Blob, filename: string): Promise<boolean> {
  if (typeof window === 'undefined') return false

  // If File System Access API (showSaveFilePicker) is supported and user is not on a restricted mobile context
  const isTouchDevice = 'ontouchstart' in window || (navigator.maxTouchPoints && navigator.maxTouchPoints > 0)
  const win = window as FilePickerWindow
  if (!isTouchDevice && typeof win.showSaveFilePicker === 'function' && window.self === window.top) {
    try {
      const ext = filename.split('.').pop() || 'm4a'
      const handle = await win.showSaveFilePicker({
        suggestedName: filename,
        types: [
          {
            description: 'Audio File',
            accept: { [blob.type || 'audio/mp4']: [`.${ext}`] },
          },
        ],
      })
      const writable = await handle.createWritable()
      await writable.write(blob)
      await writable.close()
      return true
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        // User explicitly cancelled file dialog
        return false
      }
      // Fall back to standard anchor click download below
    }
  }

  // Standard, reliable browser download anchor for PWAs and browsers
  const objectUrl = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = objectUrl
  anchor.download = filename
  anchor.rel = 'noopener'
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()

  setTimeout(() => {
    try {
      document.body.removeChild(anchor)
      URL.revokeObjectURL(objectUrl)
    } catch {
      // Ignore cleanup error
    }
  }, 3000)

  return true
}
