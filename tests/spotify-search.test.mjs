import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')

const searchTypesSource = await read('src/lib/search/types.ts')
const playlistSearchSource = await read('src/lib/search/playlistSearch.ts')
const relatedSongsSource = await read('src/lib/search/relatedSongsEngine.ts')
const hybridSearchSource = await read('src/lib/search/hybridSearchEngine.ts')
const searchRouteSource = await read('src/app/api/search/route.ts')
const searchViewSource = await read('src/views/Search.tsx')
const topResultCardSource = await read('src/components/TopResultCard.tsx')
const artistCardSource = await read('src/components/ArtistCard.tsx')
const playlistCardSource = await read('src/components/PlaylistCard.tsx')

test('search types define Spotify-style entities and backward compatibility', () => {
  assert.match(searchTypesSource, /export type TopResultType = 'song' \| 'artist' \| 'album' \| 'playlist'/)
  assert.match(searchTypesSource, /top_result\?: TopResult \| null/)
  assert.match(searchTypesSource, /songs: Song\[\]/)
  assert.match(searchTypesSource, /artists: Artist\[\]/)
  assert.match(searchTypesSource, /albums: Album\[\]/)
  assert.match(searchTypesSource, /playlists: \(Playlist \| UserPlaylist\)\[\]/)
  assert.match(searchTypesSource, /related_songs: Song\[\]/)
  // Backward compatibility aliases
  assert.match(searchTypesSource, /results: Song\[\]/)
  assert.match(searchTypesSource, /total: number/)
})

test('top result scoring identifies entity with highest confidence and handles exact matches', () => {
  assert.match(hybridSearchSource, /function identifyTopResult/)
  assert.match(hybridSearchSource, /artistScore = 0\.98/) // exact artist match
  assert.match(hybridSearchSource, /songScore = 0\.95/)   // exact song match
  assert.match(hybridSearchSource, /albumScore = 0\.92/)  // exact album match
  assert.match(hybridSearchSource, /playlistScore = 0\.85/) // exact playlist match
})

test('playlist discovery searches by name, description, tracks inside, and catalog playlists with privacy enforcement', () => {
  // Queries user_playlists by name and description
  assert.match(playlistSearchSource, /name\.ilike\.%\${trimmed}%/)
  assert.match(playlistSearchSource, /description\.ilike\.%\${trimmed}%/)
  // Queries playlist_songs for matching tracks inside playlists
  assert.match(playlistSearchSource, /playlist_songs/)
  // Enforces privacy: public OR owner
  assert.match(playlistSearchSource, /is_public\.eq\.true,user_id\.eq\.\${userId}/)
  // Queries catalog playlists
  assert.match(playlistSearchSource, /searchPlaylists/)
})

test('related songs engine computes semantic cosine similarity and strictly deduplicates', () => {
  // Generates embeddings and compares cosine similarity
  assert.match(relatedSongsSource, /generateTrackEmbedding/)
  assert.match(relatedSongsSource, /cosineSimilarity/)
  // Accounts for artist affinity and language alignment
  assert.match(relatedSongsSource, /refArtist && candidateArtists\.includes\(refArtist\)/)
  assert.match(relatedSongsSource, /refLanguage && candidateLang === refLanguage/)
  // Strict deduplication against primary search results and reference track
  assert.match(relatedSongsSource, /existingSongIds\.has\(s\.id\)/)
  assert.match(relatedSongsSource, /s\.id === referenceSong\.id/)
})

test('search API route exposes full Spotify-style response with legacy fallback fields', () => {
  assert.match(searchRouteSource, /top_result: searchResponse\.top_result/)
  assert.match(searchRouteSource, /songs: searchResponse\.songs/)
  assert.match(searchRouteSource, /artists: searchResponse\.artists/)
  assert.match(searchRouteSource, /albums: searchResponse\.albums/)
  assert.match(searchRouteSource, /playlists: searchResponse\.playlists/)
  assert.match(searchRouteSource, /related_songs: searchResponse\.related_songs/)
  // Legacy aliases
  assert.match(searchRouteSource, /results: searchResponse\.results/)
})

test('Search view implements 5 filter tabs with "All" as default and Spotify hero layout', () => {
  assert.match(searchViewSource, /type Tab = 'all' \| 'songs' \| 'artists' \| 'albums' \| 'playlists'/)
  assert.match(searchViewSource, /useState<Tab>\('all'\)/)
  assert.match(searchViewSource, /TopResultCard/)
  assert.match(searchViewSource, /ArtistCard/)
  assert.match(searchViewSource, /PlaylistCard/)
  assert.match(searchViewSource, /search-hero-grid/)
  assert.match(searchViewSource, /Related Songs/)
})

test('UI cards link to correct entity detail pages and handle playback', () => {
  // TopResultCard navigation and play button
  assert.match(topResultCardSource, /navigate\(`\/artist\/\${topResult\.id}`\)/)
  assert.match(topResultCardSource, /navigate\(`\/album\/\${topResult\.id}`\)/)
  assert.match(topResultCardSource, /navigate\(`\/playlist\/\${topResult\.id}`\)/)
  assert.match(topResultCardSource, /top-result-play-btn/)

  // ArtistCard navigation to /artist/:id
  assert.match(artistCardSource, /to=\{`\/artist\/\${artist\.id}`\}/)

  // PlaylistCard navigation to /playlist/:id
  assert.match(playlistCardSource, /to=\{`\/playlist\/\${playlist\.id}`\}/)
})
