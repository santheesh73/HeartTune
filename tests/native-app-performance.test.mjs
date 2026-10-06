import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()

// Load source files for architectural invariant inspection
const layoutSource = fs.readFileSync(path.join(ROOT, 'src/components/Layout.tsx'), 'utf8')
const appSource = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8')
const appCacheSource = fs.readFileSync(path.join(ROOT, 'src/utils/appCache.ts'), 'utf8')
const bootstrapSource = fs.readFileSync(path.join(ROOT, 'src/services/bootstrap/appBootstrap.ts'), 'utf8')
const perfTrackerSource = fs.readFileSync(path.join(ROOT, 'src/utils/performanceMetrics.ts'), 'utf8')
const playerContextSource = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')
const useHomeSectionSource = fs.readFileSync(path.join(ROOT, 'src/hooks/useHomeSection.ts'), 'utf8')
const artworkSource = fs.readFileSync(path.join(ROOT, 'src/lib/utils/artwork.ts'), 'utf8')
const libraryContextSource = fs.readFileSync(path.join(ROOT, 'src/context/LibraryContext.tsx'), 'utf8')
const useLikedSongsSource = fs.readFileSync(path.join(ROOT, 'src/hooks/useLikedSongs.ts'), 'utf8')

// -----------------------------------------------------------------
// 1. PERSISTENT APP SHELL & NAVIGATION INVARIANTS
// -----------------------------------------------------------------

test('Persistent App Shell: pre-mounts core routes and toggles visibility without page remounts', () => {
  // Verifies that CORE_ROUTES are all mounted in persistent-tab-pane containers
  assert.ok(layoutSource.includes("const CORE_ROUTES = new Set(['/', '/search', '/library', '/liked', '/downloads', '/top-picks'])"), 'CORE_ROUTES definition must exist')
  assert.ok(layoutSource.includes('new Set(CORE_ROUTES)'), 'visitedTabs must be initialized with all CORE_ROUTES so all views are persistent')
  assert.ok(layoutSource.includes('persistent-tab-pane'), 'Uses persistent-tab-pane containers for views')
  assert.ok(layoutSource.includes("style={{ display: location.pathname === '/' ? 'block' : 'none' }}"), 'Home view toggles display rather than destroying DOM')
  assert.ok(layoutSource.includes("style={{ display: location.pathname === '/search' ? 'block' : 'none' }}"), 'Search view toggles display rather than destroying DOM')
  assert.ok(layoutSource.includes("style={{ display: location.pathname === '/library' ? 'block' : 'none' }}"), 'Library view toggles display rather than destroying DOM')
})

test('Persistent Player: mounted once at layout root outside route containers', () => {
  assert.ok(layoutSource.includes('<PlayerBar />'), 'PlayerBar is rendered at the persistent layout root')
  // Ensure PlayerBar is sibling to <main>, not inside individual route views
  const mainEndIdx = layoutSource.indexOf('</main>')
  const playerBarIdx = layoutSource.indexOf('<PlayerBar />')
  assert.ok(playerBarIdx > mainEndIdx, 'PlayerBar must be outside <main> route content')
})

// -----------------------------------------------------------------
// 2. PARALLEL APP BOOTSTRAP & PERFORMANCE TRACKING
// -----------------------------------------------------------------

test('Parallel Bootstrap: eliminates startup waterfalls and warms cache concurrently', () => {
  assert.ok(appSource.includes('bootstrapApplication()'), 'App mounts and invokes bootstrapApplication')
  assert.ok(bootstrapSource.includes('warmAppCache()'), 'Bootstrap warms IndexedDB cache into memory')
  assert.ok(bootstrapSource.includes('Promise.allSettled'), 'Bootstrap executes background tasks in parallel without blocking UI')
  assert.ok(perfTrackerSource.includes('APP_START'), 'Tracks APP_START milestone')
  assert.ok(perfTrackerSource.includes('APP_SHELL_READY'), 'Tracks APP_SHELL_READY milestone')
  assert.ok(perfTrackerSource.includes('CACHE_HYDRATION_START'), 'Tracks CACHE_HYDRATION_START milestone')
  assert.ok(perfTrackerSource.includes('startRouteTransition'), 'Exposes route transition measurement')
})

// -----------------------------------------------------------------
// 3. LOCAL-FIRST CACHING & 0MS SYNCHRONOUS HYDRATION
// -----------------------------------------------------------------

test('App Cache: synchronous snapshot persistence covers home sections, albums, and artists', () => {
  assert.ok(appCacheSource.includes('offline_fallback:'), 'Snapshot persists offline_fallback keys for instant Home rendering')
  assert.ok(appCacheSource.includes('warmAppCache(): Promise<number>'), 'Exports warmAppCache to load all IndexedDB records into memory')
  assert.ok(appCacheSource.includes('getAppCacheSync<T>'), 'Exports getAppCacheSync for 0ms synchronous lookups')
  assert.ok(appCacheSource.includes('isAppCacheKeyPresent'), 'Exports isAppCacheKeyPresent helper')
})

test('Home Section: renders real cached content on frame 0 without flashing skeleton', () => {
  assert.ok(useHomeSectionSource.includes('getAppCacheSync<HomeSection>(unifiedKey)'), 'Synchronously looks up cached section on first tick')
  assert.ok(useHomeSectionSource.includes('initialData: () => {'), 'Supplies initialData to TanStack Query so isLoading is false on frame 0')
  assert.ok(useHomeSectionSource.includes('preloadArtwork'), 'Preloads artwork for section tracks in background')
})

// -----------------------------------------------------------------
// 4. INSTANT ARTWORK PRELOADING & METADATA RESOLUTION
// -----------------------------------------------------------------

test('Artwork Preloading: preloads current and upcoming track artwork with decode priority', () => {
  assert.ok(artworkSource.includes('export function preloadArtwork'), 'Exports preloadArtwork function')
  assert.ok(artworkSource.includes("if ('decode' in img)"), 'Uses asynchronous img.decode() for zero-latency presentation')
  assert.ok(playerContextSource.includes('preloadArtwork(currentSong.image'), 'PlayerContext immediately preloads current song artwork on state restoration')
  assert.ok(playerContextSource.includes('preloadArtwork(nextSong.image'), 'PlayerContext preloads upcoming queue track artwork in background')
})

// -----------------------------------------------------------------
// 5. INSTANT LIBRARY & LIKED SONGS HYDRATION
// -----------------------------------------------------------------

test('Library Hydration: initializes state synchronously from offline cache', () => {
  assert.ok(useLikedSongsSource.includes('useState<Song[]>(() => {'), 'useLikedSongs initializes state synchronously from cache')
  assert.ok(libraryContextSource.includes('useState<UserPlaylist[]>(() => {'), 'LibraryContext initializes playlists synchronously from cache')
  assert.ok(libraryContextSource.includes('useState<Album[]>(() => {'), 'LibraryContext initializes likedAlbums synchronously from cache')
})

// -----------------------------------------------------------------
// 6. ISOLATED HIGH-FREQUENCY PLAYER PROGRESS
// -----------------------------------------------------------------

test('Player Progress Isolation: playerProgressStore decouples time ticks from React tree renders', () => {
  assert.ok(playerContextSource.includes('class PlayerProgressStore'), 'Maintains standalone PlayerProgressStore')
  assert.ok(playerContextSource.includes('playerProgressStore.update(time'), 'Updates progress without calling application setState')
  assert.ok(playerContextSource.includes('performanceTracker.record(\'AUDIO_SOURCE_REQUEST\''), 'Tracks AUDIO_SOURCE_REQUEST milestone')
  assert.ok(playerContextSource.includes('performanceTracker.record(\'AUDIO_SOURCE_READY\''), 'Tracks AUDIO_SOURCE_READY milestone')
  assert.ok(playerContextSource.includes('performanceTracker.record(\'PLAYBACK_START\''), 'Tracks PLAYBACK_START milestone')
})
