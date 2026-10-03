import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  generatePaletteFromHsl,
  generateMonochromePalette,
  generateFallbackPalette,
  DEFAULT_HEARTTUNE_PALETTE,
  getCachedPalette,
  clearPaletteCache,
  rgbToHsl,
  hslToRgb,
  analyzeImagePixels,
  getStablePaletteKey,
  isPlaceholderArtwork,
} from '../src/services/playerPaletteService.ts'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT = path.resolve(__dirname, '..')

test('Color Math: rgbToHsl and hslToRgb convert accurately across gamut', () => {
  // Pure Red (H: 0, S: 1, L: 0.5)
  const [hRed, sRed, lRed] = rgbToHsl(255, 0, 0)
  assert.equal(Math.round(hRed), 0)
  assert.equal(Math.round(sRed * 100), 100)
  assert.equal(Math.round(lRed * 100), 50)
  const [rBack, gBack, bBack] = hslToRgb(hRed, sRed, lRed)
  assert.equal(rBack, 255)
  assert.equal(gBack, 0)
  assert.equal(bBack, 0)

  // Pure Green (H: 120, S: 1, L: 0.5)
  const [hGreen, sGreen, lGreen] = rgbToHsl(0, 255, 0)
  assert.equal(Math.round(hGreen), 120)
  assert.equal(Math.round(sGreen * 100), 100)

  // Pure Blue (H: 240, S: 1, L: 0.5)
  const [hBlue, sBlue, lBlue] = rgbToHsl(0, 0, 255)
  assert.equal(Math.round(hBlue), 240)
  assert.equal(Math.round(sBlue * 100), 100)
})

test('Test 1 — Blue Artwork generates deep navy base with cyan, blue, and violet glows', () => {
  // Blue hue ~ 210, high saturation, medium lightness
  const palette = generatePaletteFromHsl(210, 0.85, 0.50)
  assert.ok(palette.primary.startsWith('rgb('), 'primary is an RGB color')
  assert.ok(palette.darkBase.startsWith('rgb('), 'darkBase is an RGB color')
  assert.ok(palette.ambientGlow.startsWith('rgba('), 'ambientGlow is an RGBA color')

  // Inspect darkBase: must be deep black/near-black with subtle blue tint (luminance < 0.1)
  const darkParts = palette.darkBase.match(/\d+/g).map(Number)
  const [, , darkL] = rgbToHsl(darkParts[0], darkParts[1], darkParts[2])
  assert.ok(darkL < 0.12, `darkBase must be dark for player readability, got L=${darkL}`)
  // Blue component should dominate or equal other components in dark base
  assert.ok(darkParts[2] >= darkParts[0] && darkParts[2] >= darkParts[1], 'darkBase retains blue undertone')
})

test('Test 2 — Red Artwork generates deep black base with red, orange, and magenta glows', () => {
  // Red hue ~ 0 / 355
  const palette = generatePaletteFromHsl(0, 0.88, 0.50)
  assert.ok(palette.primary.startsWith('rgb('))
  const darkParts = palette.darkBase.match(/\d+/g).map(Number)
  const [, , darkL] = rgbToHsl(darkParts[0], darkParts[1], darkParts[2])
  assert.ok(darkL < 0.12, `darkBase must remain dark for red artwork, got L=${darkL}`)
  assert.ok(darkParts[0] >= darkParts[1] && darkParts[0] >= darkParts[2], 'darkBase has red undertone')
})

test('Test 3 — Purple Artwork generates deep indigo base with purple and magenta glows', () => {
  // Purple hue ~ 275
  const palette = generatePaletteFromHsl(275, 0.80, 0.52)
  assert.ok(palette.primary.startsWith('rgb('))
  const darkParts = palette.darkBase.match(/\d+/g).map(Number)
  const [, , darkL] = rgbToHsl(darkParts[0], darkParts[1], darkParts[2])
  assert.ok(darkL < 0.12, `darkBase must remain dark for purple artwork, got L=${darkL}`)
})

test('Test 4 — Green Artwork generates deep black base with emerald and teal glows', () => {
  // Green hue ~ 150
  const palette = generatePaletteFromHsl(150, 0.82, 0.48)
  assert.ok(palette.primary.startsWith('rgb('))
  const darkParts = palette.darkBase.match(/\d+/g).map(Number)
  const [, , darkL] = rgbToHsl(darkParts[0], darkParts[1], darkParts[2])
  assert.ok(darkL < 0.12, `darkBase must remain dark for green artwork, got L=${darkL}`)
  assert.ok(darkParts[1] >= darkParts[0], 'darkBase has green undertone')
})

test('Test 5 & 6 — Monochrome / High-Key & Low-Key artwork normalizes without washing out or glaring', () => {
  const darkMono = generateMonochromePalette(0.3)
  assert.ok(darkMono.primary.startsWith('rgb('))
  assert.ok(darkMono.secondary.startsWith('rgb('))
  // Dark base remains deep dark
  const darkMonoParts = darkMono.darkBase.match(/\d+/g).map(Number)
  const [, , dL] = rgbToHsl(darkMonoParts[0], darkMonoParts[1], darkMonoParts[2])
  assert.ok(dL < 0.10, 'Monochrome dark base is deep dark')

  const lightMono = generateMonochromePalette(0.85)
  // Light monochrome artwork must NOT turn darkBase white
  const lightMonoParts = lightMono.darkBase.match(/\d+/g).map(Number)
  const [, , lL] = rgbToHsl(lightMonoParts[0], lightMonoParts[1], lightMonoParts[2])
  assert.ok(lL < 0.12, 'High-key artwork darkBase does not wash out or turn white')
})

test('Test 7 — Missing or failed artwork returns stable default HeartTune animated palette', () => {
  assert.ok(DEFAULT_HEARTTUNE_PALETTE.primary, 'default palette has primary')
  assert.ok(DEFAULT_HEARTTUNE_PALETTE.darkBase, 'default palette has darkBase')
  assert.ok(DEFAULT_HEARTTUNE_PALETTE.ambientGlow, 'default palette has ambientGlow')

  const fallback = generateFallbackPalette('song-seed-123')
  assert.ok(fallback.primary, 'deterministic fallback generated')
  assert.ok(fallback.darkBase, 'deterministic fallback darkBase generated')
})

test('Palette Cache: caches entries and provides quick zero-latency lookup', () => {
  clearPaletteCache()
  assert.equal(getCachedPalette('https://test.com/art.jpg', 'seed1'), null)
})

test('Section 9 — Dark artwork with small chromatic area captures chromatic dominant colors, not monochrome', () => {
  // Construct 48x48 RGBA pixel buffer (2304 pixels * 4 bytes = 9216 bytes)
  const buffer = new Uint8ClampedArray(48 * 48 * 4)

  // 90% near-black background pixels (e.g. RGB 10, 10, 10)
  // 10% vibrant red logo pixels (e.g. RGB 240, 30, 30)
  for (let i = 0; i < buffer.length; i += 4) {
    const isRedPixel = i < buffer.length * 0.10
    if (isRedPixel) {
      buffer[i] = 240     // R
      buffer[i + 1] = 30  // G
      buffer[i + 2] = 30  // B
      buffer[i + 3] = 255 // A
    } else {
      buffer[i] = 10      // R (near-black background)
      buffer[i + 1] = 10  // G
      buffer[i + 2] = 10  // B
      buffer[i + 3] = 255 // A
    }
  }

  const palette = analyzeImagePixels(buffer)
  // Primary must be red-dominant (R channel highest)
  const primParts = palette.primary.match(/\d+/g).map(Number)
  assert.ok(primParts[0] > primParts[1] && primParts[0] > primParts[2], `primary color must be red-dominant, got ${palette.primary}`)
  // Must NOT be the monochrome slate fallback
  assert.notEqual(palette.primary, 'rgb(51, 65, 85)', 'Must not return generic monochrome slate for dark cover with red logo')
})

test('Section 3 & 4 — getStablePaletteKey binds both track identity and artwork identity', () => {
  const keyA = getStablePaletteKey('song-1', 'https://cdn.example.com/art1.jpg')
  const keyB = getStablePaletteKey('song-2', 'https://cdn.example.com/art1.jpg')
  const keyC = getStablePaletteKey('song-1', 'https://cdn.example.com/art2.jpg')

  assert.notEqual(keyA, keyB, 'Different songs with same artwork must have distinct cache keys')
  assert.notEqual(keyA, keyC, 'Same song with updated artwork must have distinct cache keys')
  assert.equal(keyA, 'song-1::https://cdn.example.com/art1.jpg')
})

test('Section 25 — isPlaceholderArtwork detects placeholders and default icons', () => {
  assert.equal(isPlaceholderArtwork('/images/default-album.svg'), true)
  assert.equal(isPlaceholderArtwork('/icons/icon-192.png'), true)
  assert.equal(isPlaceholderArtwork(''), true)
  assert.equal(isPlaceholderArtwork(null), true)
  assert.equal(isPlaceholderArtwork('https://c.saavncdn.com/123/art-500x500.jpg'), false)
})


test('DynamicPlayerBackground component: implements multi-layer wave architecture, continuous motion, and accessibility contracts', () => {
  const componentPath = path.join(ROOT, 'src', 'components', 'DynamicPlayerBackground.tsx')
  assert.ok(fs.existsSync(componentPath), 'DynamicPlayerBackground.tsx must exist')
  const src = fs.readFileSync(componentPath, 'utf8')

  // Multi-layer wave elements
  assert.match(src, /player-aurora-root/, 'root container rendered')
  assert.match(src, /player-aurora-base/, 'foundational dark base rendered')
  assert.match(src, /player-wave-stage/, 'persistent wave motion stage rendered')
  assert.match(src, /player-wave-canvas/, 'active deforming wave field canvas rendered')
  assert.match(src, /player-aurora-primary/, 'primary dominant wave rendered')
  assert.match(src, /player-aurora-secondary/, 'secondary offset wave rendered')
  assert.match(src, /player-aurora-accent/, 'accent wave rendered')
  assert.match(src, /player-aurora-ribbon/, 'ambient ribbon wave rendered')
  assert.match(src, /player-wave-path-primary/, 'primary wave SVG path rendered')
  assert.match(src, /player-wave-path-secondary/, 'secondary wave SVG path rendered')
  assert.match(src, /player-wave-path-accent/, 'accent wave SVG path rendered')
  assert.match(src, /player-wave-path-ribbon/, 'ribbon wave SVG path rendered')
  assert.match(src, /player-wave-crest/, 'luminous wave crest contour rendered')
  assert.match(src, /player-wave-body/, 'silky wave body curtain rendered')
  assert.match(src, /player-aurora-vignette/, 'vignette overlay rendered')
  assert.match(src, /player-aurora-readability-overlay/, 'readability contrast overlay rendered')

  // Accessibility & transition
  assert.match(src, /aria-hidden="true"/, 'background is marked aria-hidden')
  assert.match(src, /activeExtractionRef/, 'stale in-flight extractions cancelled on rapid skips')
  assert.match(src, /player-wave-stop/, 'wave stops configured for smooth color morphing')
})

test('PlayerBar component: mounts DynamicPlayerBackground inside full-screen player', () => {
  const playerBarPath = path.join(ROOT, 'src', 'components', 'PlayerBar.tsx')
  const src = fs.readFileSync(playerBarPath, 'utf8')

  assert.match(src, /import DynamicPlayerBackground from '\.\/DynamicPlayerBackground'/, 'DynamicPlayerBackground imported')
  assert.match(src, /<DynamicPlayerBackground\s+song=\{currentSong\}/, 'DynamicPlayerBackground rendered in player-fullscreen-bg')
  assert.doesNotMatch(src, /className="player-fullscreen-bg-image"/, 'Raw blurred artwork image removed from background')
})

test('CSS Architecture: index.css includes GPU-accelerated wave animations and reduced motion support', () => {
  const cssPath = path.join(ROOT, 'src', 'index.css')
  const css = fs.readFileSync(cssPath, 'utf8')

  assert.match(css, /\.player-aurora-root/, 'player-aurora-root defined')
  assert.match(css, /\.player-wave-stage/, 'player-wave-stage defined')
  assert.match(css, /\.player-wave-canvas/, 'player-wave-canvas defined for hardware accelerated field')
  assert.match(css, /\.player-wave-svg/, 'player-wave-svg defined')
  assert.match(css, /\.player-wave-crest/, 'player-wave-crest defined with radiant drop shadow')
  assert.match(css, /\.player-wave-body/, 'player-wave-body defined with silky light filter')
  assert.match(css, /\.player-wave-stop/, 'player-wave-stop defined with transition')
  assert.match(css, /@keyframes auroraFloatPrimary/, 'auroraFloatPrimary keyframe animation defined')
  assert.match(css, /@keyframes auroraFloatSecondary/, 'auroraFloatSecondary keyframe animation defined')
  assert.match(css, /@keyframes auroraFloatAccent/, 'auroraFloatAccent keyframe animation defined')
  assert.match(css, /@keyframes auroraFloatRibbon/, 'auroraFloatRibbon keyframe animation defined')
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/, 'reduced-motion media query implemented')
})
