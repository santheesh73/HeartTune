import type { DetectedProviderResult } from '../../types/import'

/**
 * Extracts a URL from free-form text (commonly produced by Android share sheets).
 */
export function extractUrlFromText(input: string): string | null {
  if (!input || typeof input !== 'string') return null
  const trimmed = input.trim()

  // Direct spotify URI check: spotify:playlist:id
  if (/^spotify:playlist:[a-zA-Z0-9]+$/i.test(trimmed)) {
    return trimmed
  }

  // Regex to match web URLs
  const urlMatch = trimmed.match(/https?:\/\/[^\s<>"{}|^~`[\]]+/i)
  if (urlMatch) {
    return urlMatch[0]
  }

  return null
}

/**
 * Validates against dangerous SSRF protocols, localhost, and private networks.
 */
export function isSafeExternalUrl(urlStr: string): boolean {
  if (!urlStr) return false

  // Spotify URI format is safe
  if (urlStr.startsWith('spotify:playlist:')) return true

  try {
    const parsed = new URL(urlStr)

    // Only allow http: and https: protocols
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false
    }

    const hostname = parsed.hostname.toLowerCase()

    // Disallow loopback / local hosts
    if (
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname === '127.0.0.1' ||
      hostname === '::1' ||
      hostname === '0.0.0.0'
    ) {
      return false
    }

    // Disallow private / link-local IP blocks (SSRF protection)
    const ipv4Match = hostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
    if (ipv4Match) {
      const first = parseInt(ipv4Match[1], 10)
      const second = parseInt(ipv4Match[2], 10)
      if (first === 10) return false
      if (first === 127) return false
      if (first === 169 && second === 254) return false // Cloud metadata / link-local
      if (first === 172 && second >= 16 && second <= 31) return false
      if (first === 192 && second === 168) return false
    }

    // Only allow known provider domains
    const allowedDomains = [
      'open.spotify.com',
      'spotify.com',
      'api.spotify.com',
      'youtube.com',
      'www.youtube.com',
      'm.youtube.com',
      'music.youtube.com',
      'youtu.be',
    ]

    return allowedDomains.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`))
  } catch {
    return false
  }
}

/**
 * Centralized detector for playlist providers.
 * Validates, sanitizes, and extracts provider and playlist ID.
 */
export function detectPlaylistProvider(rawInput: string): DetectedProviderResult | null {
  if (!rawInput || typeof rawInput !== 'string') return null

  const extracted = extractUrlFromText(rawInput)
  if (!extracted) return null

  if (!isSafeExternalUrl(extracted)) {
    return null
  }

  // 1. Spotify URI check (spotify:playlist:xxxx)
  const spotifyUriMatch = extracted.match(/^spotify:playlist:([a-zA-Z0-9]+)/i)
  if (spotifyUriMatch && spotifyUriMatch[1]) {
    return {
      provider: 'spotify',
      playlistId: spotifyUriMatch[1],
      cleanUrl: `https://open.spotify.com/playlist/${spotifyUriMatch[1]}`,
      originalInput: rawInput,
    }
  }

  try {
    const parsed = new URL(extracted)
    const hostname = parsed.hostname.toLowerCase()

    // 2. Spotify Web URL: open.spotify.com/playlist/{id} or /embed/playlist/{id}
    if (hostname === 'open.spotify.com' || hostname.endsWith('.spotify.com')) {
      const playlistMatch = parsed.pathname.match(/\/(?:embed\/)?playlist\/([a-zA-Z0-9]+)/i)
      if (playlistMatch && playlistMatch[1]) {
        return {
          provider: 'spotify',
          playlistId: playlistMatch[1],
          cleanUrl: `https://open.spotify.com/playlist/${playlistMatch[1]}`,
          originalInput: rawInput,
        }
      }
    }

    // 3. YouTube / YouTube Music URL
    const isYouTube =
      hostname === 'youtube.com' ||
      hostname === 'www.youtube.com' ||
      hostname === 'm.youtube.com' ||
      hostname === 'music.youtube.com' ||
      hostname === 'youtu.be'

    if (isYouTube) {
      // Check query parameter ?list=XXXX or &list=XXXX
      const listId = parsed.searchParams.get('list')
      if (listId && /^[a-zA-Z0-9_-]+$/.test(listId)) {
        return {
          provider: 'youtube',
          playlistId: listId,
          cleanUrl: `https://www.youtube.com/playlist?list=${listId}`,
          originalInput: rawInput,
        }
      }
    }
  } catch {
    return null
  }

  return null
}
