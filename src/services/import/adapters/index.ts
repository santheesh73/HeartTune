import type { PlaylistProvider } from '../../../types/import'
import type { PlaylistProviderAdapter } from './types'
import { spotifyAdapter } from './spotifyAdapter'
import { youtubeAdapter } from './youtubeAdapter'

const adapters: PlaylistProviderAdapter[] = [spotifyAdapter, youtubeAdapter]

export function getAdapterForProvider(provider: PlaylistProvider): PlaylistProviderAdapter | null {
  return adapters.find((a) => a.provider === provider) || null
}

export function getAdapterForInput(input: string): PlaylistProviderAdapter | null {
  return adapters.find((a) => a.canHandle(input)) || null
}

export { spotifyAdapter, youtubeAdapter }
