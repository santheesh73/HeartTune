import type { ExternalPlaylist, ExternalTrack } from '../../../types/import'
import type { PlaylistProviderAdapter, ProviderContext } from './types'
import { detectPlaylistProvider } from '../providerDetector'

interface SpotifyTrackListEmbedItem {
  uri?: string
  title?: string
  subtitle?: string // Contains artist name in embed format
  duration?: number // in ms
}

interface SpotifyApiTrackItem {
  track?: {
    id?: string
    uri?: string
    name?: string
    duration_ms?: number
    artists?: Array<{ name: string }>
    album?: { name: string; images?: Array<{ url: string }> }
  } | null
}

let cachedClientToken: { token: string; expiresAt: number } | null = null

async function getSpotifyClientCredentialsToken(): Promise<string | null> {
  const clientId = process.env.SPOTIFY_CLIENT_ID
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET

  if (!clientId || !clientSecret) return null

  if (cachedClientToken && cachedClientToken.expiresAt > Date.now() + 60000) {
    return cachedClientToken.token
  }

  try {
    const creds = Buffer.from(`${clientId}:${clientSecret}`).toString('base64')
    const response = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${creds}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    })

    if (!response.ok) return null
    const data = await response.json()
    if (data.access_token) {
      cachedClientToken = {
        token: data.access_token,
        expiresAt: Date.now() + (data.expires_in || 3600) * 1000,
      }
      return data.access_token
    }
  } catch {
    return null
  }

  return null
}

async function fetchFromSpotifyApi(
  playlistId: string,
  token: string,
  context?: ProviderContext
): Promise<ExternalPlaylist | null> {
  try {
    const res = await fetch(`https://api.spotify.com/v1/playlists/${playlistId}`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      signal: context?.signal,
    })

    if (res.status === 404) {
      throw new Error('This Spotify playlist could not be found or is private.')
    }
    if (res.status === 401 || res.status === 403) {
      return null // Fallback to public embed
    }
    if (!res.ok) {
      return null
    }

    const data = await res.json()
    const rawItems: SpotifyApiTrackItem[] = data.tracks?.items || []

    const tracks: ExternalTrack[] = rawItems
      .filter((item) => Boolean(item.track && item.track.name))
      .map((item, index) => {
        const t = item.track!
        return {
          provider: 'spotify',
          externalId: t.id || t.uri || `sp-${index}`,
          title: t.name || '',
          artists: (t.artists || []).map((a) => a.name).filter(Boolean),
          album: t.album?.name,
          durationMs: t.duration_ms,
          position: index,
          thumbnailUrl: t.album?.images?.[0]?.url,
        }
      })

    const imageUrl = data.images?.[0]?.url

    return {
      provider: 'spotify',
      externalId: playlistId,
      name: data.name || 'Imported Spotify Playlist',
      description: data.description || undefined,
      imageUrl,
      ownerName: data.owner?.display_name || undefined,
      trackCount: tracks.length,
      tracks,
    }
  } catch (err: unknown) {
    if (err instanceof Error && err.message.includes('private')) {
      throw err
    }
    return null
  }
}

async function fetchFromSpotifyEmbed(
  playlistId: string,
  context?: ProviderContext
): Promise<ExternalPlaylist> {
  // 1. Fetch public embed metadata for track list
  const embedUrl = `https://open.spotify.com/embed/playlist/${playlistId}`
  const embedRes = await fetch(embedUrl, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: context?.signal,
  })

  if (!embedRes.ok) {
    if (embedRes.status === 404) {
      throw new Error('This Spotify playlist does not exist or is private.')
    }
    throw new Error(`Spotify playlist could not be accessed (HTTP ${embedRes.status}).`)
  }

  const html = await embedRes.text()
  const idx = html.indexOf('__NEXT_DATA__')
  if (idx === -1) {
    throw new Error('Spotify playlist metadata could not be extracted.')
  }

  const scriptStart = html.indexOf('>', idx)
  const scriptEnd = html.indexOf('</script>', scriptStart)
  if (scriptStart === -1 || scriptEnd === -1) {
    throw new Error('Invalid playlist response structure from Spotify.')
  }

  const jsonStr = html.slice(scriptStart + 1, scriptEnd)
  interface SpotifyEmbedNextData {
    props?: {
      pageProps?: {
        state?: {
          data?: {
            entity?: {
              name?: string
              subtitle?: string
              description?: string
              owner?: { name?: string }
              trackList?: SpotifyTrackListEmbedItem[]
              visualIdentity?: {
                image?: Array<{ url: string }>
              }
            }
          }
        }
      }
    }
  }

  let nextData: SpotifyEmbedNextData
  try {
    nextData = JSON.parse(jsonStr)
  } catch {
    throw new Error('Failed to parse Spotify playlist data.')
  }

  const entity = nextData?.props?.pageProps?.state?.data?.entity
  if (!entity) {
    throw new Error('This Spotify playlist is empty, private, or unavailable.')
  }

  const rawTrackList: SpotifyTrackListEmbedItem[] = entity.trackList || []
  const tracks: ExternalTrack[] = rawTrackList.map((item, index) => {
    // Subtitle contains artists (e.g. "Billie Eilish", or "Anirudh Ravichander, Sid Sriram")
    const artists = (item.subtitle || '')
      .split(/[,&]/)
      .map((a: string) => a.trim())
      .filter(Boolean)

    return {
      provider: 'spotify',
      externalId: item.uri?.replace('spotify:track:', '') || `sp-${index}`,
      title: item.title || '',
      artists: artists.length > 0 ? artists : ['Unknown Artist'],
      durationMs: item.duration,
      position: index,
    }
  })

  // 2. Fetch oEmbed for clean thumbnail & high-res artwork if available
  let imageUrl: string | undefined = undefined
  try {
    const oEmbedRes = await fetch(
      `https://open.spotify.com/oembed?url=https://open.spotify.com/playlist/${playlistId}`,
      { signal: context?.signal }
    )
    if (oEmbedRes.ok) {
      const oEmbedData = await oEmbedRes.json()
      if (oEmbedData.thumbnail_url) {
        imageUrl = oEmbedData.thumbnail_url
      }
    }
  } catch {
    // Best-effort thumbnail
  }

  return {
    provider: 'spotify',
    externalId: playlistId,
    name: entity.name || 'Imported Spotify Playlist',
    description: entity.description || undefined,
    imageUrl,
    ownerName: entity.owner?.name || undefined,
    trackCount: tracks.length,
    tracks,
  }
}

export class SpotifyAdapter implements PlaylistProviderAdapter {
  readonly provider = 'spotify' as const

  canHandle(input: string): boolean {
    const detected = detectPlaylistProvider(input)
    return detected?.provider === 'spotify'
  }

  parse(input: string): { playlistId: string; url: string } | null {
    const detected = detectPlaylistProvider(input)
    if (detected?.provider === 'spotify') {
      return { playlistId: detected.playlistId, url: detected.cleanUrl }
    }
    return null
  }

  async fetchPlaylist(playlistId: string, context?: ProviderContext): Promise<ExternalPlaylist> {
    // 1. Try Spotify Web API if client credentials or user access token are available
    const token = context?.userAccessToken || (await getSpotifyClientCredentialsToken())
    if (token) {
      const apiResult = await fetchFromSpotifyApi(playlistId, token, context)
      if (apiResult && apiResult.tracks.length > 0) {
        return apiResult
      }
    }

    // 2. Fall back to public Spotify Embed reader (works without any developer API keys)
    return await fetchFromSpotifyEmbed(playlistId, context)
  }
}

export const spotifyAdapter = new SpotifyAdapter()
