import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const read = (path) => readFile(new URL(path, root), 'utf8')

const layoutSource = await read('src/components/Layout.tsx')
const appSource = await read('src/App.tsx')
const homeSource = await read('src/views/Home.tsx')
const searchSource = await read('src/views/Search.tsx')
const librarySource = await read('src/views/Library.tsx')
const albumSource = await read('src/views/Album.tsx')
const artistSource = await read('src/views/Artist.tsx')
const playlistDetailSource = await read('src/views/PlaylistDetail.tsx')
const topPicksSource = await read('src/views/TopPicks.tsx')
const yourPlaylistsSource = await read('src/components/YourPlaylistsSection.tsx')
const useGenericSectionsSource = await read('src/hooks/useGenericSections.ts')
const indexCssSource = await read('src/index.css')

test('1. Layout preserves persistent app shell and core tabs', () => {
  // CORE_ROUTES defines main tabs
  assert.match(layoutSource, /const CORE_ROUTES = new Set\(\['\/', '\/search', '\/library', '\/liked', '\/downloads', '\/top-picks'\]\)/)

  // Layout tracks visited tabs and preserves them with display: none / block
  assert.match(layoutSource, /visitedTabs\.has\('\/'\)/)
  assert.match(layoutSource, /visitedTabs\.has\('\/search'\)/)
  assert.match(layoutSource, /visitedTabs\.has\('\/library'\)/)
  assert.match(layoutSource, /visitedTabs\.has\('\/top-picks'\)/)
  assert.match(layoutSource, /style=\{\{ display: location\.pathname === '\/' \? 'block' : 'none' \}\}/)

  // Player and queue remain mounted in layout
  assert.match(layoutSource, /<PlayerBar \/>/)
  assert.match(layoutSource, /<QueueConfirmationToast \/>/)

  // HomeDeduplicationProvider is lifted to Layout so context is not unmounted during navigation
  assert.match(layoutSource, /<HomeDeduplicationProvider>/)
})

test('2. Layout implements scroll position tracking and restoration', () => {
  assert.match(layoutSource, /const scrollPositions = useRef<Map<string, number>>\(new Map\(\)\)/)
  assert.match(layoutSource, /scrollPositions\.current\.set\(location\.pathname, mainEl\.scrollTop\)/)
  assert.match(layoutSource, /const savedScroll = scrollPositions\.current\.get\(location\.pathname\)/)
  assert.match(layoutSource, /requestAnimationFrame/)
})

test('3. App.tsx configures null elements for persistent routes to prevent duplicate Outlet mounting', () => {
  assert.match(appSource, /<Route path="\/" element=\{null\} \/>/)
  assert.match(appSource, /<Route path="\/search" element=\{null\} \/>/)
  assert.match(appSource, /<Route path="\/library" element=\{null\} \/>/)
  assert.match(appSource, /<Route path="\/top-picks" element=\{null\} \/>/)
})

test('4. Home.tsx initializes feed configs synchronously and eliminates artificial staggered entrance', () => {
  // Configs are initialized synchronously with useState(() => generateHomeFeedConfigs(...))
  assert.match(homeSource, /useState<HomeFeedConfig\[\]>\(\(\) =>/)
  assert.match(homeSource, /generateHomeFeedConfigs\(user\?\.id \|\| null, language\)/)

  // No artificial staggered animation delay (e.g. delay: i * 0.05)
  assert.doesNotMatch(homeSource, /delay:\s*i\s*\*\s*0\.05/)

  // Eager loading for above-the-fold sections
  assert.match(homeSource, /eager=\{i < 6\}/)
})

test('5. Search.tsx caches query and results in memory across navigation', () => {
  assert.match(searchSource, /const searchMemoryCache = new Map<string, CachedSearchResults>\(\)/)
  assert.match(searchSource, /searchMemoryCache\.get\(cacheKey\)/)
  assert.match(searchSource, /searchMemoryCache\.set\(cacheKey, \{/)
})

test('6. Library and YourPlaylistsSection use TanStack Query cache via useGenericSections', () => {
  // useGenericSections hook defined with 15min staleTime
  assert.match(useGenericSectionsSource, /queryKey: \['generic-sections', language\]/)
  assert.match(useGenericSectionsSource, /staleTime: 15 \* 60 \* 1000/)

  // Library uses the hook
  assert.match(librarySource, /useGenericSections\(language\)/)

  // YourPlaylistsSection uses the hook
  assert.match(yourPlaylistsSource, /useGenericSections\(language\)/)
})

test('7. Album and Artist views use TanStack Query for instant return navigation', () => {
  // Album view
  assert.match(albumSource, /useQuery/)
  assert.match(albumSource, /queryKey: \['album', id\]/)
  assert.match(albumSource, /staleTime: 15 \* 60 \* 1000/)

  // Artist view
  assert.match(artistSource, /useQuery/)
  assert.match(artistSource, /queryKey: \['artist-full', id\]/)
  assert.match(artistSource, /staleTime: 15 \* 60 \* 1000/)
})

test('8. PlaylistDetail and TopPicks implement caching for zero-skeleton return visits', () => {
  // PlaylistDetail has in-memory cache
  assert.match(playlistDetailSource, /const playlistDetailCache = new Map<string, UserPlaylist>\(\)/)
  assert.match(playlistDetailSource, /playlistDetailCache\.get\(cacheKey\)/)

  // TopPicks uses query cache
  assert.match(topPicksSource, /useQuery\(/)
  assert.match(topPicksSource, /queryKey: \['top-picks-data', language\]/)
})

test('9. index.css has persistent-tab-pane styling for seamless switching', () => {
  assert.match(indexCssSource, /\.persistent-tab-pane\s*\{[\s\S]*?width:\s*100%;[\s\S]*?min-height:\s*100%;[\s\S]*?\}/)
})
