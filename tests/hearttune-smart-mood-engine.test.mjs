import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import {
  BASE_MOOD_VISUAL_PROFILES,
  NEUTRAL_MOOD_PROFILE,
  DEFAULT_MOOD_VISUAL_PROFILE,
  detectMoodProfile,
  getEffectiveVisualProfile,
  interpolateMoodVisualProfile,
  calculateMoodCompatibility,
  getCachedMood,
  setCachedMood,
} from '../src/services/mood/moodEngine.ts'

const srcDir = path.resolve('src')

test('Section 2 & 3 — Core Concept: Normalized Mood Profile & 12 Canonical Categories', () => {
  const CANONICAL_MOODS = [
    'chill',
    'energetic',
    'sad',
    'emotional',
    'happy',
    'upbeat',
    'romantic',
    'dark',
    'focus',
    'dreamy',
    'party',
    'epic',
  ]

  assert.equal(
    Object.keys(BASE_MOOD_VISUAL_PROFILES).length,
    12,
    'Exactly 12 canonical mood profiles must be defined'
  )

  for (const mood of CANONICAL_MOODS) {
    assert.ok(
      BASE_MOOD_VISUAL_PROFILES[mood],
      `Canonical mood '${mood}' must have a base visual profile`
    )
    const profile = BASE_MOOD_VISUAL_PROFILES[mood]
    assert.ok(profile.movementSpeed > 0, `${mood}: movementSpeed > 0`)
    assert.ok(profile.waveAmplitude > 0, `${mood}: waveAmplitude > 0`)
    assert.ok(profile.visualIntensity > 0, `${mood}: visualIntensity > 0`)
    assert.ok(profile.gradientSpeed > 0, `${mood}: gradientSpeed > 0`)
    assert.ok(profile.particleAmount > 0, `${mood}: particleAmount > 0`)
    assert.ok(profile.particleSpeed > 0, `${mood}: particleSpeed > 0`)
    assert.ok(profile.glowIntensity > 0, `${mood}: glowIntensity > 0`)
    assert.ok(profile.contrast > 0, `${mood}: contrast > 0`)
    assert.ok(profile.saturation > 0, `${mood}: saturation > 0`)
    assert.ok(profile.brightness > 0, `${mood}: brightness > 0`)
    assert.ok(profile.transitionDuration >= 500, `${mood}: transitionDuration >= 500ms`)
    assert.ok(profile.pulseStrength > 0, `${mood}: pulseStrength > 0`)
  }
})

test('Sections 11–22 — Mood Visual Profile Character Mappings', () => {
  const chill = BASE_MOOD_VISUAL_PROFILES.chill
  const energetic = BASE_MOOD_VISUAL_PROFILES.energetic
  const sad = BASE_MOOD_VISUAL_PROFILES.sad
  const party = BASE_MOOD_VISUAL_PROFILES.party
  const focus = BASE_MOOD_VISUAL_PROFILES.focus
  const epic = BASE_MOOD_VISUAL_PROFILES.epic

  // Chill vs Energetic / Party
  assert.ok(
    chill.movementSpeed < energetic.movementSpeed,
    'Chill wave speed must be calmer than Energetic wave speed'
  )
  assert.ok(
    chill.waveAmplitude < energetic.waveAmplitude,
    'Chill wave amplitude must be gentler than Energetic wave amplitude'
  )
  assert.ok(
    chill.transitionDuration > energetic.transitionDuration,
    'Chill transition duration must be longer and smoother than Energetic'
  )
  assert.ok(
    party.pulseStrength > chill.pulseStrength,
    'Party pulse reaction must be stronger than Chill'
  )
  assert.ok(
    party.particleAmount > chill.particleAmount,
    'Party particle amount must be greater than Chill'
  )

  // Sad atmosphere
  assert.ok(
    sad.brightness < chill.brightness,
    'Sad atmosphere has reduced brightness'
  )
  assert.ok(
    sad.saturation < energetic.saturation,
    'Sad atmosphere has subdued saturation'
  )

  // Focus mode
  assert.ok(
    focus.visualIntensity <= 0.4,
    'Focus mode maintains low visual intensity for lyric readability'
  )
  assert.ok(
    focus.particleAmount <= 20,
    'Focus mode reduces particle activity'
  )

  // Epic mode
  assert.ok(
    epic.waveAmplitude >= 1.3,
    'Epic mode features large waves and strong bass response'
  )
})

test('Section 7 & 8 — Mood Detection: Metadata Priority & Multi-lingual Heuristics', () => {
  // Test 1: Authoritative metadata overrides heuristic
  const metadataSong = {
    id: 'meta-1',
    name: 'Unknown Sound',
    duration: 210,
    album: { id: 'alb-1', name: 'Original Album' },
    artists: { primary: [{ id: 'art-1', name: 'Artist' }] },
    mood: 'epic',
    energy: 0.9,
    valence: 0.75,
    tempo: 0.8,
  }
  const detectedMeta = detectMoodProfile(metadataSong)
  assert.equal(detectedMeta.mood, 'epic')
  assert.equal(detectedMeta.source, 'metadata')
  assert.ok(detectedMeta.confidence >= 0.9, 'Authoritative metadata yields high confidence >= 0.9')

  // Test 2: Multi-lingual Tamil club/party track heuristic
  const tamilPartySong = {
    id: 'party-1',
    name: 'Aaluma Doluma Remix Dhol EDM',
    duration: 240,
    album: { id: 'alb-2', name: 'Vedalam' },
    artists: { primary: [{ id: 'art-2', name: 'Anirudh Ravichander' }] },
  }
  const detectedParty = detectMoodProfile(tamilPartySong)
  assert.equal(detectedParty.mood, 'party')
  assert.equal(detectedParty.source, 'heuristic')
  assert.ok(detectedParty.energy >= 0.8, 'Party track has high energy')

  // Test 3: Hindi emotional / heartbreak song heuristic
  const sadSong = {
    id: 'sad-1',
    name: 'Channa Mereya Dard-E-Dil Alvida',
    duration: 310,
    album: { id: 'alb-3', name: 'Ae Dil Hai Mushkil' },
    artists: { primary: [{ id: 'art-3', name: 'Arijit Singh' }] },
  }
  const detectedSad = detectMoodProfile(sadSong)
  assert.equal(detectedSad.mood, 'sad')
  assert.ok(detectedSad.valence <= 0.35, 'Sad song has low valence')

  // Test 4: Romantic love song heuristic
  const romanticSong = {
    id: 'love-1',
    name: 'Kesariya Dil Deewana Romantic Love',
    duration: 260,
    album: { id: 'alb-4', name: 'Brahmastra' },
    artists: { primary: [{ id: 'art-4', name: 'Pritam' }] },
  }
  const detectedRomantic = detectMoodProfile(romanticSong)
  assert.equal(detectedRomantic.mood, 'romantic')
  assert.equal(detectedRomantic.atmosphere, 'warm')

  // Test 5: Fallback neutral track when no signals exist
  const neutralSong = {
    id: 'plain-1',
    name: 'Track 04',
    duration: 220,
    album: { id: 'alb-5', name: 'Untitled' },
    artists: { primary: [] },
  }
  const detectedFallback = detectMoodProfile(neutralSong)
  assert.ok(['chill', 'upbeat', 'emotional'].includes(detectedFallback.mood))
  assert.equal(detectedFallback.source, 'fallback')
  assert.ok(
    detectedFallback.confidence <= 0.5,
    'Fallback classification reports honest lower confidence'
  )
})

test('Section 9 & 10 — Confidence Scaling & Visual Profile Blending', () => {
  const highConfProfile = {
    mood: 'party',
    energy: 0.95,
    valence: 0.85,
    tempo: 0.85,
    intensity: 0.9,
    atmosphere: 'electric',
    confidence: 0.95,
  }

  const lowConfProfile = {
    mood: 'party',
    energy: 0.95,
    valence: 0.85,
    tempo: 0.85,
    intensity: 0.9,
    atmosphere: 'electric',
    confidence: 0.35,
  }

  const highVisual = getEffectiveVisualProfile(highConfProfile, 'balanced', true)
  const lowVisual = getEffectiveVisualProfile(lowConfProfile, 'balanced', true)
  const defaultVisual = DEFAULT_MOOD_VISUAL_PROFILE

  // High confidence adapts strongly towards party visual profile (wave amplitude ~1.45)
  assert.ok(
    highVisual.waveAmplitude > lowVisual.waveAmplitude,
    'High confidence produces stronger visual adaptation than low confidence'
  )

  // Low confidence stays closer to default neutral profile (amplitude ~1.0)
  assert.ok(
    Math.abs(lowVisual.waveAmplitude - defaultVisual.waveAmplitude) <
      Math.abs(highVisual.waveAmplitude - defaultVisual.waveAmplitude),
    'Low confidence blends gently towards neutral baseline'
  )

  // When Smart Mood is disabled, returns default neutral visual profile
  const disabledVisual = getEffectiveVisualProfile(highConfProfile, 'balanced', false)
  assert.equal(disabledVisual.movementSpeed, defaultVisual.movementSpeed)
  assert.equal(disabledVisual.waveAmplitude, defaultVisual.waveAmplitude)
  assert.equal(disabledVisual.visualIntensity, defaultVisual.visualIntensity)
})

test('Section 37 — Visual Intensity Preferences (Subtle, Balanced, Dynamic)', () => {
  const testProfile = {
    mood: 'energetic',
    energy: 0.85,
    valence: 0.75,
    tempo: 0.8,
    intensity: 0.85,
    atmosphere: 'dynamic',
    confidence: 0.9,
  }

  const subtleVisual = getEffectiveVisualProfile(testProfile, 'subtle', true)
  const balancedVisual = getEffectiveVisualProfile(testProfile, 'balanced', true)
  const dynamicVisual = getEffectiveVisualProfile(testProfile, 'dynamic', true)

  assert.ok(
    subtleVisual.waveAmplitude < balancedVisual.waveAmplitude,
    'Subtle preference reduces wave amplitude'
  )
  assert.ok(
    subtleVisual.visualIntensity < balancedVisual.visualIntensity,
    'Subtle preference reduces visual intensity'
  )
  assert.ok(
    dynamicVisual.waveAmplitude > balancedVisual.waveAmplitude,
    'Dynamic preference enhances wave amplitude'
  )
  assert.ok(
    dynamicVisual.pulseStrength > balancedVisual.pulseStrength,
    'Dynamic preference enhances pulse strength'
  )
})

test('Section 26 & 27 — Song-to-Song Visual Profile Smooth Interpolation', () => {
  const chillVisual = BASE_MOOD_VISUAL_PROFILES.chill
  const energeticVisual = BASE_MOOD_VISUAL_PROFILES.energetic

  // At t=0, equals chillVisual
  const atZero = interpolateMoodVisualProfile(chillVisual, energeticVisual, 0)
  assert.equal(atZero.movementSpeed, chillVisual.movementSpeed)
  assert.equal(atZero.waveAmplitude, chillVisual.waveAmplitude)

  // At t=0.5, midpoint without NaN or sudden jumps
  const atHalf = interpolateMoodVisualProfile(chillVisual, energeticVisual, 0.5)
  assert.ok(atHalf.movementSpeed > chillVisual.movementSpeed)
  assert.ok(atHalf.movementSpeed < energeticVisual.movementSpeed)
  assert.ok(atHalf.waveAmplitude > chillVisual.waveAmplitude)
  assert.ok(atHalf.waveAmplitude < energeticVisual.waveAmplitude)
  assert.ok(!isNaN(atHalf.movementSpeed))
  assert.ok(!isNaN(atHalf.contrast))

  // At t=1.0, equals energeticVisual
  const atOne = interpolateMoodVisualProfile(chillVisual, energeticVisual, 1)
  assert.equal(atOne.movementSpeed, energeticVisual.movementSpeed)
  assert.equal(atOne.waveAmplitude, energeticVisual.waveAmplitude)
})

test('Section 29 — Mood Profile Caching & Idempotency', () => {
  const testSong = {
    id: 'cache-test-song-42',
    name: 'Kutti Story Master',
    duration: 210,
    album: { id: 'alb-42', name: 'Master' },
    artists: { primary: [{ id: 'art-42', name: 'Vijay' }] },
  }

  const calculated1 = detectMoodProfile(testSong)
  const cached = getCachedMood('cache-test-song-42')
  assert.ok(cached, 'Mood profile must be stored in cache')
  assert.equal(cached.mood, calculated1.mood)

  const calculated2 = detectMoodProfile(testSong)
  assert.equal(
    calculated1,
    calculated2,
    'Subsequent calls return cached instance with 0 computation'
  )
})

test('Section 31 & 32 — Smart Mix Mood Compatibility & Session Arc', () => {
  const chillMood = {
    mood: 'chill',
    energy: 0.25,
    valence: 0.6,
    tempo: 0.3,
    intensity: 0.3,
    atmosphere: 'calm',
    confidence: 0.9,
  }

  const dreamyMood = {
    mood: 'dreamy',
    energy: 0.32,
    valence: 0.65,
    tempo: 0.35,
    intensity: 0.35,
    atmosphere: 'ethereal',
    confidence: 0.88,
  }

  const partyMood = {
    mood: 'party',
    energy: 0.95,
    valence: 0.9,
    tempo: 0.9,
    intensity: 0.95,
    atmosphere: 'electric',
    confidence: 0.92,
  }

  const sadMood = {
    mood: 'sad',
    energy: 0.2,
    valence: 0.15,
    tempo: 0.25,
    intensity: 0.2,
    atmosphere: 'melancholy',
    confidence: 0.9,
  }

  // Chill -> Dreamy is high compatibility (smooth session arc)
  const chillDreamyCompat = calculateMoodCompatibility(chillMood, dreamyMood)
  assert.ok(
    chillDreamyCompat >= 0.75,
    `Chill -> Dreamy must have high compatibility: ${chillDreamyCompat}`
  )

  // Chill -> Party is low compatibility (abrupt jump)
  const chillPartyCompat = calculateMoodCompatibility(chillMood, partyMood)
  assert.ok(
    chillDreamyCompat > chillPartyCompat,
    'Chill -> Dreamy must score significantly higher than Chill -> Party'
  )

  // Party -> Sad is disjoint transition
  const partySadCompat = calculateMoodCompatibility(partyMood, sadMood)
  assert.ok(
    partySadCompat < 0.45,
    'Party -> Sad must have low compatibility to prevent jarring mood drops'
  )

  // Test Smart Mix scoring integration with mood affinity
  const currentSong = {
    id: 's-chill',
    name: 'Relaxing Breeze Melody',
    duration: 210,
    language: 'tamil',
    album: { id: 'alb-1', name: 'Chill Waves' },
    artists: { primary: [{ id: 'art-1', name: 'Ilayaraja' }] },
  }

  const compatibleCandidate = {
    id: 's-dreamy',
    name: 'Dreamy Cloud Moonlight',
    duration: 220,
    language: 'tamil',
    album: { id: 'alb-2', name: 'Atmospheres' },
    artists: { primary: [{ id: 'art-1', name: 'Ilayaraja' }] },
  }

  const jarringCandidate = {
    id: 's-party',
    name: 'Loud DJ Club Remix Bass Boost',
    duration: 180,
    language: 'tamil',
    album: { id: 'alb-3', name: 'EDM Party' },
    artists: { primary: [{ id: 'art-3', name: 'DJ Party' }] },
  }

  const curMood = detectMoodProfile(currentSong)
  const compMood = detectMoodProfile(compatibleCandidate)
  const jarrMood = detectMoodProfile(jarringCandidate)

  const compAffinity = calculateMoodCompatibility(curMood, compMood)
  const jarrAffinity = calculateMoodCompatibility(curMood, jarrMood)

  assert.ok(
    compAffinity > jarrAffinity,
    `Compatible candidate (${compAffinity.toFixed(2)}) must outrank jarring candidate (${jarrAffinity.toFixed(2)})`
  )

  const smartMixPath = path.join(srcDir, 'services', 'smartmix', 'smartMixEngine.ts')
  const smartMixSrc = fs.readFileSync(smartMixPath, 'utf8')
  assert.ok(
    smartMixSrc.includes('calculateMoodCompatibility') &&
    smartMixSrc.includes('detectMoodProfile') &&
    smartMixSrc.includes('Mood affinity'),
    'smartMixEngine integrates mood compatibility into calculateSmartMixScore'
  )
})

test('Section 23, 33, 35 & 36 — Architecture & UI Contract Verifications', () => {
  const dynamicBgPath = path.join(srcDir, 'components', 'DynamicPlayerBackground.tsx')
  const dynamicBgSrc = fs.readFileSync(dynamicBgPath, 'utf8')

  const waveVisualizerPath = path.join(srcDir, 'components', 'HearttuneWaveVisualizer.tsx')
  const waveVisualizerSrc = fs.readFileSync(waveVisualizerPath, 'utf8')

  const playerBarPath = path.join(srcDir, 'components', 'PlayerBar.tsx')
  const playerBarSrc = fs.readFileSync(playerBarPath, 'utf8')

  const experienceContextPath = path.join(srcDir, 'context', 'ExperienceContext.tsx')
  const experienceContextSrc = fs.readFileSync(experienceContextPath, 'utf8')

  const settingsPath = path.join(srcDir, 'views', 'Settings.tsx')
  const settingsSrc = fs.readFileSync(settingsPath, 'utf8')

  // 1. Artwork remains color authority: DynamicPlayerBackground binds artwork palette
  assert.ok(
    dynamicBgSrc.includes('--song-accent') && dynamicBgSrc.includes('palette?.accent'),
    'Artwork palette remains the color authority'
  )
  assert.ok(
    dynamicBgSrc.includes('--mood-brightness') && dynamicBgSrc.includes('--mood-contrast'),
    'Mood modulates brightness, contrast, and saturation via CSS variables'
  )

  // 2. Wave visualizer consumes moodVisualProfile outside React re-render loops
  assert.ok(
    waveVisualizerSrc.includes('moodVisualProfile'),
    'HearttuneWaveVisualizer accepts moodVisualProfile'
  )
  assert.ok(
    waveVisualizerSrc.includes('stateRef.current.moodVisualProfile'),
    'HearttuneWaveVisualizer passes moodVisualProfile to stateRef for 60fps rendering without React re-renders'
  )

  // 3. Lyrics readability: Visualizer throttles intensity when lyrics view is open
  assert.ok(
    dynamicBgSrc.includes('visualizerIntensity * 0.3'),
    'Visualizer throttles when lyrics are open for 100% lyric readability'
  )

  // 4. Subtle mood pill in PlayerBar fullscreen view
  assert.ok(
    playerBarSrc.includes('player-fullscreen-mood-pill'),
    'PlayerBar displays subtle mood pill in fullscreen player'
  )

  // 5. Next track prefetching in PlayerBar includes mood detection
  assert.ok(
    playerBarSrc.includes('detectMoodProfile(nextSong)'),
    'Upcoming queue prefetch extracts mood profile before song plays'
  )

  // 6. User control: Smart Mood Environment ON/OFF toggle in Settings and ExperienceContext
  assert.ok(
    experienceContextSrc.includes('toggleSmartMood') &&
      experienceContextSrc.includes('isSmartMoodEnabled'),
    'ExperienceContext exposes isSmartMoodEnabled and toggleSmartMood'
  )
  assert.ok(
    settingsSrc.includes('Smart Music Mood') &&
      settingsSrc.includes('Visual Intensity Preference'),
    'Settings page exposes user control for Smart Music Mood and Visual Intensity'
  )
})
