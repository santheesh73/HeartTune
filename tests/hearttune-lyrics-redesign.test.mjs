import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()

const lyricsPanelSource = fs.readFileSync(path.join(ROOT, 'src/components/LyricsPanel.tsx'), 'utf8')
const playerBarSource = fs.readFileSync(path.join(ROOT, 'src/components/PlayerBar.tsx'), 'utf8')
const backgroundSource = fs.readFileSync(path.join(ROOT, 'src/components/DynamicPlayerBackground.tsx'), 'utf8')
const indexCssSource = fs.readFileSync(path.join(ROOT, 'src/index.css'), 'utf8')

test('Section 3 & 20 — Dedicated Centered Lyrics Viewport with Constrained Reading Width', () => {
  assert.ok(
    lyricsPanelSource.includes('lyrics-viewport-container'),
    'LyricsPanel uses dedicated lyrics-viewport-container'
  )
  assert.ok(
    indexCssSource.includes('.lyrics-viewport-container'),
    'index.css defines .lyrics-viewport-container'
  )
  assert.ok(
    indexCssSource.includes('max-width: 780px'),
    'Lyrics column is constrained to a comfortable reading width (approx 780px max)'
  )
  assert.ok(
    indexCssSource.includes('mask-image: linear-gradient') || indexCssSource.includes('-webkit-mask-image: linear-gradient'),
    'Viewport employs vertical edge fade masks for smooth visual cutoff'
  )
})

test('Section 5 & 6 — Redesigned Typography and Refined Visual Hierarchy', () => {
  assert.ok(
    lyricsPanelSource.includes('lyrics-line-active'),
    'Active line has dedicated styling class lyrics-line-active'
  )
  assert.ok(
    lyricsPanelSource.includes('scale-[1.025]'),
    'Active line has subtle scale enhancement'
  )
  assert.ok(
    lyricsPanelSource.includes('dist <= 2'),
    'Nearby lines (distance <= 2) are distinguished in hierarchy'
  )
  assert.ok(
    lyricsPanelSource.includes('text-white/60') && lyricsPanelSource.includes('text-white/30'),
    'Inactive and distant lines have subdued opacities (60% and 30%)'
  )
})

test('Section 4 & 14 — Tamil and Latin Typography Specialization', () => {
  assert.ok(
    lyricsPanelSource.includes('lyrics-lang-tamil') && lyricsPanelSource.includes('lyrics-lang-latin'),
    'LyricsPanel switches between dedicated Tamil and Latin typography classes'
  )
  assert.ok(
    indexCssSource.includes('.lyrics-lang-tamil'),
    'index.css defines .lyrics-lang-tamil rules'
  )
  assert.ok(
    indexCssSource.includes('Mukta Malar') && indexCssSource.includes('Noto Sans Tamil'),
    'Tamil typography uses high-quality font stack with Mukta Malar & Noto Sans Tamil'
  )
  assert.ok(
    indexCssSource.includes('line-height: 1.55'),
    'Tamil line-height is comfortably spaced (1.55) to prevent glyph collisions'
  )
})

test('Section 8 & 9 — Focal Auto-Scroll (40-55%) and Manual Scroll with "Jump to Current"', () => {
  assert.ok(
    lyricsPanelSource.includes('0.44'),
    'Active line is positioned in comfortable focal zone around 44% of viewport height'
  )
  assert.ok(
    lyricsPanelSource.includes('Jump to current'),
    'Displays Jump to current button when user scrolls manually'
  )
  assert.ok(
    lyricsPanelSource.includes('resumeAutoScroll'),
    'Resumes smooth auto-scroll when user returns to current lyric'
  )
})

test('Section 10, 11, 12, 13 — Quiet Header, Secondary Song Info, and Minimal Language Chips', () => {
  assert.ok(
    playerBarSource.includes('player-fullscreen-topbar-lyrics'),
    'PlayerBar switches to quiet minimal topbar in lyrics mode'
  )
  assert.ok(
    playerBarSource.includes('lyrics-header-title') && playerBarSource.includes('lyrics-header-artist'),
    'Song title and artist are presented as secondary, compact header context'
  )
  assert.ok(
    lyricsPanelSource.includes('role="tablist"') && lyricsPanelSource.includes('role="tab"'),
    'Language selector pills are accessible tabs'
  )
  assert.ok(
    lyricsPanelSource.includes('Synced'),
    'Displays subtle Synced micro-indicator'
  )
})

test('Section 15 & 16 — Dynamic Background Readability Layer and Visualizer Intensity Throttling', () => {
  assert.ok(
    playerBarSource.includes('dimmed={showLyrics}'),
    'PlayerBar passes dimmed state to DynamicPlayerBackground when lyrics are active'
  )
  assert.ok(
    backgroundSource.includes('visualizerIntensity * 0.3'),
    'Visualizer intensity throttled to ~30% in lyrics mode to prevent interference'
  )
  assert.ok(
    backgroundSource.includes('player-lyrics-backdrop-overlay'),
    'DynamicPlayerBackground renders player-lyrics-backdrop-overlay when dimmed'
  )
  assert.ok(
    indexCssSource.includes('.player-lyrics-backdrop-overlay'),
    'index.css defines dark atmospheric readability gradient and blur'
  )
})

test('Section 17 & 18 — Slim Progress Bar and Quiet Player Controls in Lyrics Mode', () => {
  assert.ok(
    playerBarSource.includes('player-fullscreen-bottom-lyrics'),
    'PlayerBar applies player-fullscreen-bottom-lyrics in lyrics mode'
  )
  assert.ok(
    indexCssSource.includes('.player-fullscreen-bottom-lyrics .player-fullscreen-progress-bar'),
    'index.css defines slim progress bar rules for lyrics mode'
  )
  assert.ok(
    indexCssSource.includes('height: 3px'),
    'Progress bar height is slimmed down to 3px'
  )
})

test('Section 24 & 25 — Accessibility & Micro-Tick Rendering Performance', () => {
  assert.ok(
    lyricsPanelSource.includes('ActiveIndexTracker'),
    'ActiveIndexTracker isolates high-frequency audio progress updates'
  )
  assert.ok(
    lyricsPanelSource.includes('prefers-reduced-motion'),
    'Prefers-reduced-motion respected in auto-scroll behavior'
  )
  assert.ok(
    indexCssSource.includes('@media (prefers-reduced-motion: reduce)'),
    'index.css disables active line transforms when reduced motion is preferred'
  )
})

test('Section 26 — Beginning of lyrics starts naturally from the top of the viewport', () => {
  assert.ok(
    lyricsPanelSource.includes('lyrics-lines-scroll-wrapper'),
    'LyricsPanel uses lyrics-lines-scroll-wrapper'
  )
  assert.ok(
    indexCssSource.includes('.lyrics-lines-scroll-wrapper'),
    'index.css defines .lyrics-lines-scroll-wrapper'
  )
  assert.ok(
    !indexCssSource.includes('padding-top: calc(44vh') && !indexCssSource.includes('padding-top: calc(42vh'),
    'Lyrics lines wrapper does not force 44vh empty space at beginning'
  )
})

test('Section 27 — Dedicated Desktop-alone lyrics font size increase', () => {
  assert.ok(
    indexCssSource.includes('@media (min-width: 1024px)'),
    'index.css defines dedicated media query for desktop screens (min-width: 1024px)'
  )
  assert.ok(
    indexCssSource.includes('--lyric-size-active-short') && indexCssSource.includes('--lyric-size-active-long'),
    'index.css defines responsive CSS tokens for active and distant lyrics sizing'
  )
  assert.ok(
    lyricsPanelSource.includes('--lyric-size-active-short'),
    'LyricsPanel utilizes responsive CSS tokens for active line sizing'
  )
})

