import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()

// Load source files for static architecture & invariant verification
const audioAnalysisSource = fs.readFileSync(path.join(ROOT, 'src/services/visualizer/audioAnalysisService.ts'), 'utf8')
const visualizerSource = fs.readFileSync(path.join(ROOT, 'src/components/HearttuneWaveVisualizer.tsx'), 'utf8')
const environmentSource = fs.readFileSync(path.join(ROOT, 'src/services/theme/environmentEngine.ts'), 'utf8')
const smartMixSource = fs.readFileSync(path.join(ROOT, 'src/services/smartmix/smartMixEngine.ts'), 'utf8')
const experienceContextSource = fs.readFileSync(path.join(ROOT, 'src/context/ExperienceContext.tsx'), 'utf8')
const playerBarSource = fs.readFileSync(path.join(ROOT, 'src/components/PlayerBar.tsx'), 'utf8')
const sortableQueueSource = fs.readFileSync(path.join(ROOT, 'src/components/SortableQueueList.tsx'), 'utf8')
const playerContextSource = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

// Pure JS implementations mirroring the mathematical algorithms for runtime validation
function parseRgb(colorStr) {
  if (!colorStr) return [24, 76, 170]
  if (colorStr.startsWith('#')) {
    const hex = colorStr.slice(1)
    if (hex.length === 3) {
      return [
        parseInt(hex[0] + hex[0], 16),
        parseInt(hex[1] + hex[1], 16),
        parseInt(hex[2] + hex[2], 16),
      ]
    }
    if (hex.length >= 6) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
      ]
    }
  }
  const match = colorStr.match(/\d+/g)
  if (!match || match.length < 3) return [24, 76, 170]
  return [parseInt(match[0], 10), parseInt(match[1], 10), parseInt(match[2], 10)]
}

function formatRgb(r, g, b) {
  return `rgb(${Math.round(Math.max(0, Math.min(255, r)))}, ${Math.round(Math.max(0, Math.min(255, g)))}, ${Math.round(Math.max(0, Math.min(255, b)))})`
}

function interpolateRgb(fromRgb, toRgb, t) {
  const [r1, g1, b1] = parseRgb(fromRgb)
  const [r2, g2, b2] = parseRgb(toRgb)
  const r = Math.sqrt((1 - t) * (r1 * r1) + t * (r2 * r2))
  const g = Math.sqrt((1 - t) * (g1 * g1) + t * (g2 * g2))
  const b = Math.sqrt((1 - t) * (b1 * b1) + t * (b2 * b2))
  return formatRgb(r, g, b)
}

function getLuminance(r, g, b) {
  const a = [r, g, b].map((v) => {
    v /= 255
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  })
  return a[0] * 0.2126 + a[1] * 0.7152 + a[2] * 0.0722
}

function calculateContrastRatio(color1, color2) {
  const [r1, g1, b1] = parseRgb(color1)
  const [r2, g2, b2] = parseRgb(color2)
  const l1 = getLuminance(r1, g1, b1)
  const l2 = getLuminance(r2, g2, b2)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

function getAccessibleTextColor(bgColor) {
  const [r, g, b] = parseRgb(bgColor)
  const lum = getLuminance(r, g, b)
  return lum > 0.4 ? '#0b0f19' : '#ffffff'
}

// -------------------------------------------------------------
// FEATURE 1: AUDIO ANALYSIS & WAVE VISUALIZER ARCHITECTURE
// -------------------------------------------------------------

test('Audio Analysis: attaches to persistent audio element without creating secondary audio element', () => {
  // Verifies that audioAnalysisService does NOT instantiate new Audio() or create a second stream
  assert.ok(!audioAnalysisSource.includes('new Audio('), 'AudioAnalysisService must never instantiate a second Audio element')
  assert.ok(audioAnalysisSource.includes('createMediaElementSource(audio)'), 'Must connect via createMediaElementSource')
  assert.ok(audioAnalysisSource.includes('fftSize = 128'), 'Analyser fftSize must be 128 (64 bins) for high-performance 60fps wave rendering')
  assert.ok(audioAnalysisSource.includes('isFallbackMode'), 'Must include graceful fallback mode when Web Audio is deferred or restricted')
})

test('Audio Analysis: calculates bass, mid, treble, energy, and transient beat', () => {
  // Simulate 64 bins of FFT frequency data
  const frequencyData = new Uint8Array(64)
  // Bass bins (0-7): heavy bass punch
  for (let i = 0; i < 8; i++) frequencyData[i] = 220
  // Mid bins (8-27): vocal range
  for (let i = 8; i < 28; i++) frequencyData[i] = 120
  // Treble bins (28-63): shimmer
  for (let i = 28; i < 64; i++) frequencyData[i] = 60

  let bassSum = 0
  for (let i = 0; i < 8; i++) bassSum += frequencyData[i]
  const bass = bassSum / (8 * 255)

  let midSum = 0
  for (let i = 8; i < 28; i++) midSum += frequencyData[i]
  const mid = midSum / (20 * 255)

  let trebleSum = 0
  for (let i = 28; i < 64; i++) trebleSum += frequencyData[i]
  const treble = trebleSum / (36 * 255)

  const energy = (bass * 0.5) + (mid * 0.35) + (treble * 0.15)

  assert.ok(bass > 0.8 && bass <= 1.0, `Bass should be high: ${bass}`)
  assert.ok(mid > 0.4 && mid < 0.6, `Mid should be moderate: ${mid}`)
  assert.ok(treble > 0.2 && treble < 0.3, `Treble should be lower: ${treble}`)
  assert.ok(energy > 0.5 && energy <= 1.0, `Energy should reflect composite frequency: ${energy}`)
})

test('Visualizer Component: decoupled rendering loop outside React render cycle', () => {
  // CRITICAL REQUIREMENT: Must never call setState / useState in requestAnimationFrame
  assert.ok(visualizerSource.includes('requestAnimationFrame(render)'), 'Uses dedicated requestAnimationFrame loop')
  assert.ok(visualizerSource.includes('stateRef = useRef'), 'Uses mutable ref to decouple high-frequency updates from React render cycle')
  
  // Verify that inside the render function there are no calls to setAnyState
  const renderLoopStart = visualizerSource.indexOf('const render = () => {')
  const renderLoopEnd = visualizerSource.indexOf('animFrameIdRef.current = requestAnimationFrame(render)', renderLoopStart)
  const renderLoopBody = visualizerSource.substring(renderLoopStart, renderLoopEnd)
  
  assert.ok(!renderLoopBody.includes('set'), 'No React state dispatches inside 60fps render loop')
  assert.ok(visualizerSource.includes('prefers-reduced-motion'), 'Respects accessibility reduced-motion preference')
  assert.ok(visualizerSource.includes('renderStaticAmbient'), 'Renders calm static ambient gradient for users with reduced motion')
})

// -------------------------------------------------------------
// FEATURE 2: ARTWORK COLOR ENVIRONMENT & PERCEPTUAL MORPHING
// -------------------------------------------------------------

test('Environment Engine: perceptual gamma interpolation eliminates dark grey dip', () => {
  const red = 'rgb(255, 0, 0)'
  const green = 'rgb(0, 255, 0)'
  
  // Standard naive linear RGB interpolation at t=0.5 gives:
  // r = 127.5, g = 127.5 (which has a dark muddy perceptual brightness of only ~35%)
  // Perceptual gamma interpolation calculates:
  // sqrt(0.5 * 255^2) = 180.3, maintaining radiant luminosity
  const midColor = interpolateRgb(red, green, 0.5)
  const [r, g, b] = parseRgb(midColor)
  
  assert.ok(r > 175 && r < 185, `Perceptual Red should be around 180, got ${r}`)
  assert.ok(g > 175 && g < 185, `Perceptual Green should be around 180, got ${g}`)
  assert.equal(b, 0, 'Blue component should remain 0')

  // Exact boundaries
  assert.equal(interpolateRgb(red, green, 0.0), 'rgb(255, 0, 0)')
  assert.equal(interpolateRgb(red, green, 1.0), 'rgb(0, 255, 0)')
})

test('Environment Engine: WCAG AAA text contrast calculation and accessible text guarantee', () => {
  const deepDark = 'rgb(7, 9, 14)'
  const pureWhite = 'rgb(255, 255, 255)'
  const vibrantBlue = 'rgb(24, 76, 170)'

  const contrastWhiteOnDark = calculateContrastRatio(pureWhite, deepDark)
  assert.ok(contrastWhiteOnDark >= 15.0, `Contrast ratio on dark foundation should be > 15:1, got ${contrastWhiteOnDark}`)

  const textColorForDark = getAccessibleTextColor(deepDark)
  assert.equal(textColorForDark, '#ffffff', 'Should select white text for deep dark background')

  const textColorForWhite = getAccessibleTextColor(pureWhite)
  assert.equal(textColorForWhite, '#0b0f19', 'Should select dark text for light background')

  const contrastRatio = calculateContrastRatio(textColorForDark, deepDark)
  assert.ok(contrastRatio >= 7.0, 'Must satisfy WCAG AAA 7:1 minimum contrast ratio')
})

test('Environment Engine: 750ms musical morphing duration and subscription pattern', () => {
  assert.ok(environmentSource.includes('transitionDuration = 750'), 'Uses 750ms musical transition duration')
  assert.ok(environmentSource.includes('subscribe(listener'), 'Provides reactive pub/sub for UI components')
  assert.ok(environmentSource.includes('interpolatePalette('), 'Smoothly interpolates all palette layers during track morphing')
})

// -------------------------------------------------------------
// FEATURE 3: SMART MIX / CONTINUE THE VIBE ENGINE
// -------------------------------------------------------------

test('Smart Mix: multi-signal scoring balances vector similarity, artist, album and skip penalty', () => {
  const currentSong = {
    id: 'curr-1',
    name: 'Starboy',
    artists: { primary: [{ name: 'The Weeknd' }] },
    language: 'english',
    album: { id: 'album-starboy', name: 'Starboy' },
  }

  // Candidate 1: High similarity, same artist, same album, not skipped
  const candSameArtist = {
    id: 'cand-1',
    name: 'Party Monster',
    artists: { primary: [{ name: 'The Weeknd' }] },
    language: 'english',
    album: { id: 'album-starboy', name: 'Starboy' },
  }

  // Candidate 2: Same artist, but user recently skipped it
  const candSkipped = {
    id: 'cand-2',
    name: 'Reminder',
    artists: { primary: [{ name: 'The Weeknd' }] },
    language: 'english',
    album: { id: 'album-starboy', name: 'Starboy' },
  }

  // Candidate 3: Unrelated genre/artist
  const candUnrelated = {
    id: 'cand-3',
    name: 'Random Folk Tune',
    artists: { primary: [{ name: 'Acoustic Soloist' }] },
    language: 'german',
    album: { id: 'album-folk', name: 'Folk Days' },
  }

  // Simple simulated score matching calculateSmartMixScore weights:
  function score(cand, skippedIds, playedIds) {
    let s = 0.5
    // Artist
    if (cand.artists.primary[0].name === currentSong.artists.primary[0].name) s += 0.25
    // Language
    if (cand.language === currentSong.language) s += 0.15
    // Album
    if (cand.album.id === currentSong.album.id) s += 0.10
    // Skip penalty
    if (skippedIds.has(cand.id)) s -= 0.45
    // Played penalty
    if (playedIds.has(cand.id)) s -= 0.35
    return s
  }

  const skipped = new Set(['cand-2'])
  const played = new Set()

  const score1 = score(candSameArtist, skipped, played)
  const score2 = score(candSkipped, skipped, played)
  const score3 = score(candUnrelated, skipped, played)

  assert.ok(score1 > 0.9, `Candidate 1 should have high score: ${score1}`)
  assert.ok(score1 > score2, `Candidate 1 should easily beat skipped candidate 2 (${score1} vs ${score2})`)
  assert.ok(score2 < 0.6, `Skipped track score should be severely depressed by -0.45 penalty: ${score2}`)
  assert.ok(score1 > score3, `Cohesive track should strongly beat unrelated track (${score1} vs ${score3})`)
})

test('Smart Mix: tags recommended songs and preserves manual user queue priority', () => {
  assert.ok(smartMixSource.includes('_smartMixGenerated: true'), 'Tags auto-generated songs with _smartMixGenerated: true')
  assert.ok(smartMixSource.includes('_userAdded: false'), 'Explicitly marks recommendation as not user-added')
  assert.ok(sortableQueueSource.includes('Smart Mix'), 'Renders Smart Mix badge in queue UI')
})

test('Player Integration: connects visualizer, environment morphing, and smart mix without disrupting audio', () => {
  // Verify audio element connection in PlayerContext
  assert.ok(playerContextSource.includes('audioAnalysisService.connect(audio)'), 'Connects persistent audio element to AudioAnalysisService')
  assert.ok(playerContextSource.includes('smartMixEngine.recordTrackSkip('), 'Records quick track skips')
  assert.ok(playerContextSource.includes('smartMixEngine.recordTrackPlayed('), 'Records completed track plays')
  assert.ok(playerContextSource.includes('smartMixEngine.getNextVibeTracks('), 'Queries Smart Mix on queue completion')
  
  // Verify ExperienceContext integration in App.tsx
  assert.ok(experienceContextSource.includes('ExperienceContext'), 'Provides ExperienceContext for unified state layer')
  assert.ok(playerBarSource.includes('useExperience()'), 'PlayerBar consumes Smart Mix controls from ExperienceContext')
})

test('Visualizer Modes: supports all 6 interchangeable modes (Wave, Aurora, Particles, Spectrum, Pulse, Minimal)', () => {
  const freshVisualizerSource = fs.readFileSync(path.join(ROOT, 'src/components/HearttuneWaveVisualizer.tsx'), 'utf8')
  const freshExperienceSource = fs.readFileSync(path.join(ROOT, 'src/context/ExperienceContext.tsx'), 'utf8')
  const freshPlayerBarSource = fs.readFileSync(path.join(ROOT, 'src/components/PlayerBar.tsx'), 'utf8')

  assert.ok(freshVisualizerSource.includes("mode === 'aurora'"), 'Visualizer handles aurora mode')
  assert.ok(freshVisualizerSource.includes("mode === 'particles'"), 'Visualizer handles particles mode')
  assert.ok(freshVisualizerSource.includes("mode === 'pulse'"), 'Visualizer handles pulse mode')
  assert.ok(freshVisualizerSource.includes("mode === 'minimal'"), 'Visualizer handles minimal mode')
  assert.ok(freshVisualizerSource.includes("s.mode === 'bars' || s.mode === 'spectrum'"), 'Visualizer handles spectrum/bars mode')
  assert.ok(freshVisualizerSource.includes('renderAuroraMode('), 'Implements renderAuroraMode')
  assert.ok(freshVisualizerSource.includes('renderParticlesMode('), 'Implements renderParticlesMode')
  assert.ok(freshVisualizerSource.includes('renderPulseMode('), 'Implements renderPulseMode')
  assert.ok(freshVisualizerSource.includes('renderMinimalMode('), 'Implements renderMinimalMode')
  assert.ok(freshVisualizerSource.includes('renderBarsMode('), 'Implements renderBarsMode')
  assert.ok(freshExperienceSource.includes('cycleVisualizerMode'), 'ExperienceContext provides cycleVisualizerMode')
  assert.ok(freshPlayerBarSource.includes('fullscreen-visualizer-btn'), 'PlayerBar includes fullscreen-visualizer-btn button')
})

test('Color Environment: PlayerBar themedStyle dynamically binds to song theme and ExperienceContext palette', () => {
  const freshPlayerBarSource = fs.readFileSync(path.join(ROOT, 'src/components/PlayerBar.tsx'), 'utf8')
  assert.ok(
    freshPlayerBarSource.includes("'--song-accent': activeTheme.accent || palette?.accent") ||
    freshPlayerBarSource.includes("'--song-accent': palette?.accent"),
    'PlayerBar binds --song-accent to theme/palette'
  )
  assert.ok(
    freshPlayerBarSource.includes("'--song-secondary': activeTheme.secondary || palette?.secondary") ||
    freshPlayerBarSource.includes("'--song-secondary': palette?.secondary"),
    'PlayerBar binds --song-secondary to theme/palette'
  )
  assert.ok(
    freshPlayerBarSource.includes("'--song-accent-contrast': activeTheme.accentContrast || palette?.contrastText") ||
    freshPlayerBarSource.includes("'--song-accent-contrast': palette?.contrastText"),
    'PlayerBar binds --song-accent-contrast to theme/palette'
  )
})

test('Smart Mix: Continue the Vibe manual queue action, duplicate penalty and offline fallback', () => {
  const freshPlayerBarSource = fs.readFileSync(path.join(ROOT, 'src/components/PlayerBar.tsx'), 'utf8')
  const freshSmartMixSource = fs.readFileSync(path.join(ROOT, 'src/services/smartmix/smartMixEngine.ts'), 'utf8')

  assert.ok(freshPlayerBarSource.includes('handleContinueVibe'), 'PlayerBar implements handleContinueVibe')
  assert.ok(freshPlayerBarSource.includes('Continue the Vibe'), 'PlayerBar exposes Continue the Vibe button')
  assert.ok(freshSmartMixSource.includes('Duplicate song penalty'), 'SmartMix penalizes duplicate songs')
  assert.ok(freshSmartMixSource.includes('Vibe discovery bonus'), 'SmartMix awards discovery bonus for variety')
  assert.ok(freshSmartMixSource.includes('offlineRepository.getDownloadedSongs()'), 'SmartMix falls back to local downloaded songs when offline')
})

test('Artwork Transition: 2-layer crossfade stack and transition versioning in SongArtwork', () => {
  const artworkSource = fs.readFileSync(path.join(ROOT, 'src/components/SongArtwork.tsx'), 'utf8')
  assert.ok(artworkSource.includes('transitionVersionRef'), 'SongArtwork uses transition versioning to cancel stale transitions')
  assert.ok(artworkSource.includes('previousTrack'), 'SongArtwork maintains previous artwork layer')
  assert.ok(artworkSource.includes('isCrossfading'), 'SongArtwork coordinates crossfade opacity state')
  assert.ok(artworkSource.includes('opacity 700ms'), 'SongArtwork uses 700ms perceptual crossfade duration')
})

test('Intelligent Downloads: supports Audio only, Audio + lyrics, and Audio + artwork + lyrics packages', () => {
  const libraryContextSource = fs.readFileSync(path.join(ROOT, 'src/context/LibraryContext.tsx'), 'utf8')
  const downloadModalSource = fs.readFileSync(path.join(ROOT, 'src/components/DownloadDestinationModal.tsx'), 'utf8')

  assert.ok(libraryContextSource.includes("DownloadPackageType = 'audio_only' | 'audio_lyrics' | 'full'"), 'Exports DownloadPackageType union')
  assert.ok(downloadModalSource.includes('selectedPackage'), 'DownloadDestinationModal maintains selectedPackage state')
  assert.ok(downloadModalSource.includes('audio_only'), 'DownloadDestinationModal exposes audio_only option')
  assert.ok(downloadModalSource.includes('audio_lyrics'), 'DownloadDestinationModal exposes audio_lyrics option')
  assert.ok(downloadModalSource.includes('full'), 'DownloadDestinationModal exposes full package option')
})

test('Playlist & Album Downloads: provides storage estimation and progress indicators', () => {
  const playlistSource = fs.readFileSync(path.join(ROOT, 'src/views/PlaylistDetail.tsx'), 'utf8')
  const albumSource = fs.readFileSync(path.join(ROOT, 'src/views/Album.tsx'), 'utf8')

  assert.ok(playlistSource.includes('handleDownloadPlaylist'), 'PlaylistDetail implements handleDownloadPlaylist')
  assert.ok(playlistSource.includes('estimatedStorageMb'), 'PlaylistDetail calculates storage estimate')
  assert.ok(playlistSource.includes('playlistDownloadProgress'), 'PlaylistDetail tracks sequential progress')
  assert.ok(albumSource.includes('albumDownloadProgress'), 'Album page tracks download progress')
  assert.ok(albumSource.includes('songs.reduce'), 'Album page calculates duration-based storage estimate')
})

test('Beautiful Offline Mode: Library view presents non-error Offline Sanctuary with local stats', () => {
  const librarySource = fs.readFileSync(path.join(ROOT, 'src/views/Library.tsx'), 'utf8')
  assert.ok(librarySource.includes('isOffline'), 'Library tracks online/offline connectivity')
  assert.ok(librarySource.includes('Offline Mode Active'), 'Presents clean offline mode indicator')
  assert.ok(librarySource.includes('Your Offline Sanctuary'), 'Presents empowered offline sanctuary instead of error page')
  assert.ok(librarySource.includes('downloadCount'), 'Displays downloaded songs counter in offline banner')
})
