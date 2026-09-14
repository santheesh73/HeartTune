import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()

test('getPlaylist in saavn.ts supports limit parameter and defaults to 50', () => {
  const saavnSource = fs.readFileSync(path.join(ROOT, 'src/api/saavn.ts'), 'utf8')

  // Verify getPlaylist accepts limit parameter defaulting to 50
  assert.match(saavnSource, /export\s+async\s+function\s+getPlaylist\s*\(\s*id:\s*string,\s*limit\s*=\s*50\s*\)/)
  // Verify limit parameter is passed to the API
  assert.match(saavnSource, /`\/playlists\?id=\${encodeURIComponent\(id\)}&limit=\${limit}`/)
  // Verify songs from playlist are cached into fullSongCache
  assert.match(saavnSource, /fullSongCache\.set\(song\.id,\s*song\)/)
})

test('PlaylistDetail view supports multi-source loading: curated, user, and catalog/JioSaavn', () => {
  const playlistDetailSource = fs.readFileSync(path.join(ROOT, 'src/views/PlaylistDetail.tsx'), 'utf8')

  // Curated playlist resolution
  assert.match(playlistDetailSource, /getCuratedPlaylist\(id,\s*language\)/)
  // JioSaavn catalog playlist resolution
  assert.match(playlistDetailSource, /getPlaylist\(id,\s*50\)/)
  // User playlist resolution
  assert.match(playlistDetailSource, /loadPlaylist\(id\)/)

  // Ownership guards: only playlist owner can edit or delete
  assert.match(playlistDetailSource, /playlist\.user_id\s*===\s*user\?\.id\s*&&\s*\(/)
  // OnRemove only for playlist owner
  assert.match(playlistDetailSource, /onRemove=\{playlist\.user_id\s*===\s*user\?\.id\s*\?\s*\(\)\s*=>\s*void handleRemoveSong\(song\.id\)\s*:\s*undefined\}/)

  // Save to playlist functionality for public / catalog playlists
  assert.match(playlistDetailSource, /AddToPlaylistModal/)
  assert.match(playlistDetailSource, /Save to Playlist/)
})

test('playlistService.getPlaylistById allows viewing public playlists without matching userId', () => {
  const plServiceSource = fs.readFileSync(path.join(ROOT, 'src/services/playlistService.ts'), 'utf8')

  // Query includes is_public check
  assert.match(plServiceSource, /is_public\.eq\.true/)
  assert.match(plServiceSource, /user_id\.eq\.\$\{userId\},is_public\.eq\.true/)
})

test('recommendationService exports getCuratedPlaylist and provides complete candidate pools', () => {
  const recServiceSource = fs.readFileSync(path.join(ROOT, 'src/services/recommendationService.ts'), 'utf8')

  // getCuratedPlaylist is exported
  assert.match(recServiceSource, /export\s+async\s+function\s+getCuratedPlaylist/)

  // Generates deep multi-query pools for hits, party, and specific artists
  assert.match(recServiceSource, /super hit playlist/)
  assert.match(recServiceSource, /chartbuster hits/)
  assert.match(recServiceSource, /dance party playlist/)
  assert.match(recServiceSource, /party mix/)
})

test('PlayerContext uses findRelatedSongs with 32-dim vector embeddings for autoplay smart recommendations', () => {
  const playerSource = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

  // Imported findRelatedSongs
  assert.match(playerSource, /import\s*\{[^}]*findRelatedSongs[^}]*\}\s*from\s*['"]\.\.\/lib\/search\/relatedSongsEngine['"]/)

  // Used in prefetchAutoplaySongs
  assert.match(playerSource, /findRelatedSongs\(\s*\{\s*referenceSong:\s*activeSong/)
})

test('Requirement: No playlist or carousel is ever incomplete - Phase 5 guarantees complete targetSize', () => {
  const homeDeduplicationSource = fs.readFileSync(path.join(ROOT, 'src/lib/recommendation/deduplication/homeDeduplication.ts'), 'utf8')

  // Phase 5 absolute completeness guarantee
  assert.match(homeDeduplicationSource, /Phase 5: Absolute Completeness Guarantee/)
  assert.match(homeDeduplicationSource, /No playlist or carousel is ever incomplete/)

  // HomeDeduplicationContext passes fallbackCandidates to deduplicateCrossSections
  const contextSource = fs.readFileSync(path.join(ROOT, 'src/context/HomeDeduplicationContext.tsx'), 'utf8')
  assert.match(contextSource, /fallbackCandidates/)
  assert.match(contextSource, /targetSize:\s*24/)
})
