import type { ExternalPlaylist, ExternalTrack } from '../../../types/import'
import type { PlaylistProviderAdapter, ProviderContext } from './types'
import { detectPlaylistProvider } from '../providerDetector'

/**
 * Cleans YouTube noise tags from titles such as (Official Music Video), [8K], etc.
 */
export function cleanYouTubeTitle(rawTitle: string): string {
  if (!rawTitle) return ''
  return rawTitle
    .replace(/\s*[([]\s*(?:official\s*(?:music\s*)?video|official\s*audio|official\s*lyric\s*video|lyric\s*video|visualizer|audio|video\s*song|4k|8k|60fps|hd|remastered)\s*[)\]]/gi, '')
    .replace(/\s*[-–—]\s*(?:official\s*(?:music\s*)?video|video\s*song|official\s*audio)$/gi, '')
    .trim()
}

/**
 * Parses raw YouTube video title into structured track name and artist(s).
 * Handles common conventions:
 * 1. "Artist - Track Title"
 * 2. "Track Title | Movie | Artist"
 * 3. "Track Title by Artist"
 */
export function parseYouTubeVideoMetadata(
  rawTitle: string,
  channelName?: string
): { title: string; artists: string[] } {
  const cleaned = cleanYouTubeTitle(rawTitle)

  // 1. "Artist - Track Title"
  if (cleaned.includes(' - ')) {
    const parts = cleaned.split(' - ')
    if (parts.length >= 2) {
      const artistPart = parts[0].trim()
      const titlePart = parts.slice(1).join(' - ').trim()

      const artists = artistPart
        .split(/[,&/|]/)
        .map((a) => a.trim())
        .filter(Boolean)

      return {
        title: cleanYouTubeTitle(titlePart),
        artists: artists.length > 0 ? artists : [channelName || 'Unknown Artist'],
      }
    }
  }

  // 2. "Track Title | Movie / Artist..."
  if (cleaned.includes(' | ')) {
    const parts = cleaned.split(' | ').map((p) => p.trim())
    const title = cleanYouTubeTitle(parts[0])
    const otherParts = parts.slice(1)
    const artists = otherParts
      .flatMap((p) => p.split(/[,&]/))
      .map((a) => a.trim())
      .filter((a) => a.length > 0 && !/^(video|song|movie|official|tamil|telugu|hindi)$/i.test(a))

    return {
      title,
      artists: artists.length > 0 ? artists.slice(0, 3) : [channelName || 'Unknown Artist'],
    }
  }

  // Fallback: title is cleaned title, artist is channel name
  const fallbackArtist = (channelName || '')
    .replace(/\s*[-–—]?\s*(?:topic|vevo|official|channel|music)$/gi, '')
    .trim()

  return {
    title: cleaned,
    artists: fallbackArtist ? [fallbackArtist] : ['Unknown Artist'],
  }
}

async function fetchFromYouTubeApi(
  playlistId: string,
  apiKey: string,
  context?: ProviderContext
): Promise<ExternalPlaylist | null> {
  try {
    // 1. Get playlist snippet
    const plRes = await fetch(
      `https://www.googleapis.com/youtube/v3/playlists?part=snippet&id=${playlistId}&key=${apiKey}`,
      { signal: context?.signal }
    )
    if (!plRes.ok) return null
    const plData = await plRes.json()
    const plItem = plData.items?.[0]
    if (!plItem) {
      throw new Error('This YouTube playlist does not exist or is private.')
    }

    // 2. Get playlist items (up to 50)
    const itemsRes = await fetch(
      `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&playlistId=${playlistId}&maxResults=50&key=${apiKey}`,
      { signal: context?.signal }
    )
    if (!itemsRes.ok) return null
    const itemsData = await itemsRes.json()

    interface YouTubeApiPlaylistItem {
      snippet?: {
        title?: string
        channelTitle?: string
        videoOwnerChannelTitle?: string
        thumbnails?: {
          high?: { url: string }
          medium?: { url: string }
          default?: { url: string }
        }
      }
      contentDetails?: {
        videoId?: string
      }
    }

    const rawItems: YouTubeApiPlaylistItem[] = itemsData.items || []
    const tracks: ExternalTrack[] = rawItems
      .filter((item) => {
        const title = item.snippet?.title
        return Boolean(title && title !== 'Private video' && title !== 'Deleted video')
      })
      .map((item, index: number) => {
        const parsed = parseYouTubeVideoMetadata(
          item.snippet?.title || '',
          item.snippet?.videoOwnerChannelTitle || item.snippet?.channelTitle
        )

        return {
          provider: 'youtube' as const,
          externalId: item.contentDetails?.videoId || `yt-${index}`,
          title: parsed.title,
          artists: parsed.artists,
          position: index,
          thumbnailUrl:
            item.snippet?.thumbnails?.high?.url ||
            item.snippet?.thumbnails?.medium?.url ||
            item.snippet?.thumbnails?.default?.url,
        }
      })

    return {
      provider: 'youtube',
      externalId: playlistId,
      name: plItem.snippet?.title || 'Imported YouTube Playlist',
      description: plItem.snippet?.description || undefined,
      imageUrl:
        plItem.snippet?.thumbnails?.high?.url ||
        plItem.snippet?.thumbnails?.medium?.url,
      ownerName: plItem.snippet?.channelTitle || undefined,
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

async function fetchFromYouTubePublic(
  playlistId: string,
  context?: ProviderContext
): Promise<ExternalPlaylist> {
  const url = `https://www.youtube.com/playlist?list=${playlistId}`
  const res = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: context?.signal,
  })

  if (!res.ok) {
    throw new Error(`YouTube playlist could not be accessed (HTTP ${res.status}).`)
  }

  const html = await res.text()

  const idx = html.indexOf('ytInitialData')
  if (idx === -1) {
    throw new Error('YouTube playlist data could not be parsed.')
  }

  const start = html.indexOf('{', idx)
  let depth = 0
  let end = start
  for (let i = start; i < html.length; i++) {
    if (html[i] === '{') depth++
    else if (html[i] === '}') {
      depth--
      if (depth === 0) {
        end = i + 1
        break
      }
    }
  }

  interface YouTubeWebInitialData {
    alerts?: Array<{
      alertRenderer?: {
        text?: {
          runs?: Array<{ text?: string }>
        }
      }
    }>
    microformat?: {
      microformatDataRenderer?: {
        title?: string
        description?: string
        thumbnail?: {
          thumbnails?: Array<{ url: string }>
        }
      }
    }
    header?: {
      playlistHeaderRenderer?: {
        title?: {
          simpleText?: string
          runs?: Array<{ text?: string }>
        }
        playlistHeaderBanner?: {
          heroPlaylistThumbnailRenderer?: {
            thumbnail?: {
              thumbnails?: Array<{ url: string }>
            }
          }
        }
        numVideosText?: {
          runs?: Array<{ text?: string }>
        }
      }
    }
    metadata?: {
      playlistMetadataRenderer?: {
        title?: string
        description?: string
      }
    }
    contents?: {
      twoColumnBrowseResultsRenderer?: {
        tabs?: Array<{
          tabRenderer?: {
            content?: {
              sectionListRenderer?: {
                contents?: Array<{
                  itemSectionRenderer?: {
                    contents?: Array<{
                      lockupViewModel?: {
                        contentId?: string
                        metadata?: {
                          lockupMetadataViewModel?: {
                            title?: { content?: string }
                            metadata?: {
                              contentMetadataViewModel?: {
                                metadataRows?: Array<{
                                  metadataParts?: Array<{ text?: { content?: string } }>
                                }>
                              }
                            }
                          }
                        }
                      }
                      playlistVideoListRenderer?: {
                        contents?: Array<{
                          playlistVideoRenderer?: {
                            title?: {
                              runs?: Array<{ text?: string }>
                              simpleText?: string
                            }
                            shortBylineText?: {
                              runs?: Array<{ text?: string }>
                            }
                            videoId?: string
                            lengthSeconds?: string
                            thumbnail?: {
                              thumbnails?: Array<{ url: string }>
                            }
                          }
                        }>
                      }
                    }>
                  }
                }>
              }
            }
          }
        }>
      }
    }
  }

  let json: YouTubeWebInitialData
  try {
    json = JSON.parse(html.slice(start, end)) as YouTubeWebInitialData
  } catch {
    throw new Error('Failed to parse YouTube playlist JSON.')
  }

  // Check error alerts
  if (Array.isArray(json.alerts)) {
    for (const a of json.alerts) {
      const text = a?.alertRenderer?.text?.runs?.[0]?.text || ''
      if (/does not exist|private/i.test(text)) {
        throw new Error('This YouTube playlist does not exist or is private.')
      }
    }
  }

  // Playlist title
  const title =
    json.microformat?.microformatDataRenderer?.title ||
    json.header?.playlistHeaderRenderer?.title?.simpleText ||
    json.metadata?.playlistMetadataRenderer?.title ||
    'Imported YouTube Playlist'

  // Extract video items
  const tracks: ExternalTrack[] = []

  // Check new lockupViewModel format
  const secList =
    json.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
      ?.sectionListRenderer?.contents
  const itemSec = secList?.[0]?.itemSectionRenderer?.contents

  if (Array.isArray(itemSec)) {
    for (const item of itemSec) {
      if (item.lockupViewModel) {
        const lockup = item.lockupViewModel
        const meta = lockup?.metadata?.lockupMetadataViewModel
        const rawTitle = meta?.title?.content || ''
        if (!rawTitle || rawTitle === '[Private video]' || rawTitle === '[Deleted video]') {
          continue
        }

        const channel =
          meta?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]
            ?.text?.content

        const parsed = parseYouTubeVideoMetadata(rawTitle, channel)

        tracks.push({
          provider: 'youtube',
          externalId: lockup.contentId || `yt-${tracks.length}`,
          title: parsed.title,
          artists: parsed.artists,
          position: tracks.length,
        })
      }
    }
  }

  // Check legacy playlistVideoRenderer format if lockupViewModel was empty
  if (tracks.length === 0) {
    const plContents =
      itemSec?.[0]?.playlistVideoListRenderer?.contents ||
      json.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content
        ?.sectionListRenderer?.contents?.[0]?.itemSectionRenderer?.contents?.[0]
        ?.playlistVideoListRenderer?.contents

    if (Array.isArray(plContents)) {
      for (const item of plContents) {
        if (item.playlistVideoRenderer) {
          const v = item.playlistVideoRenderer
          const rawTitle = v.title?.runs?.[0]?.text || v.title?.simpleText || ''
          if (!rawTitle || rawTitle === '[Private video]' || rawTitle === '[Deleted video]') {
            continue
          }

          const channel = v.shortBylineText?.runs?.[0]?.text
          const parsed = parseYouTubeVideoMetadata(rawTitle, channel)

          tracks.push({
            provider: 'youtube',
            externalId: v.videoId || `yt-${tracks.length}`,
            title: parsed.title,
            artists: parsed.artists,
            durationMs: v.lengthSeconds ? parseInt(v.lengthSeconds, 10) * 1000 : undefined,
            position: tracks.length,
          })
        }
      }
    }
  }

  if (tracks.length === 0) {
    throw new Error('No playable videos could be found in this YouTube playlist.')
  }

  return {
    provider: 'youtube',
    externalId: playlistId,
    name: title,
    description: json.microformat?.microformatDataRenderer?.description || undefined,
    imageUrl:
      json.microformat?.microformatDataRenderer?.thumbnail?.thumbnails?.[0]?.url || undefined,
    trackCount: tracks.length,
    tracks,
  }
}

export class YouTubeAdapter implements PlaylistProviderAdapter {
  readonly provider = 'youtube' as const

  canHandle(input: string): boolean {
    const detected = detectPlaylistProvider(input)
    return detected?.provider === 'youtube'
  }

  parse(input: string): { playlistId: string; url: string } | null {
    const detected = detectPlaylistProvider(input)
    if (detected?.provider === 'youtube') {
      return { playlistId: detected.playlistId, url: detected.cleanUrl }
    }
    return null
  }

  async fetchPlaylist(playlistId: string, context?: ProviderContext): Promise<ExternalPlaylist> {
    const apiKey = process.env.YOUTUBE_API_KEY || process.env.GOOGLE_API_KEY
    if (apiKey) {
      const apiResult = await fetchFromYouTubeApi(playlistId, apiKey, context)
      if (apiResult && apiResult.tracks.length > 0) {
        return apiResult
      }
    }

    return await fetchFromYouTubePublic(playlistId, context)
  }
}

export const youtubeAdapter = new YouTubeAdapter()
