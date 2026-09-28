import type { ExternalPlaylist, PlaylistProvider } from '../../../types/import'

export interface ProviderContext {
  signal?: AbortSignal
  maxTracks?: number
  userAccessToken?: string
}

export interface PlaylistProviderAdapter {
  readonly provider: PlaylistProvider
  canHandle(input: string): boolean
  parse(input: string): { playlistId: string; url: string } | null
  fetchPlaylist(playlistId: string, context?: ProviderContext): Promise<ExternalPlaylist>
}
