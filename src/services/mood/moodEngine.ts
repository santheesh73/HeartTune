/**
 * HeartTune Smart Music Mood Engine
 *
 * Implements track-level normalized mood detection, stable mood profiles,
 * centralized visual profile mappings, smooth interpolation, caching, and
 * Smart Mix mood compatibility scoring.
 *
 * CRITICAL ARCHITECTURAL CONSTRAINTS:
 * 1. Zero disruption to audio playback, volume, seeking, queue, or Media Session.
 * 2. Artwork remains the primary color authority; mood modulates movement,
 *    intensity, amplitude, particles, glow, brightness, contrast, and saturation.
 * 3. Mood is a stable track-level characteristic calculated once per song.
 * 4. Real-time audio metrics modulate on top of base mood parameters.
 * 5. Low-confidence classifications produce subtle adaptations.
 * 6. Zero per-frame React re-render loops: visual rendering consumes mood parameters
 *    outside React render cycles.
 */

import type { Song } from '../../types'

export type MoodCategory =
  | 'chill'
  | 'energetic'
  | 'sad'
  | 'emotional'
  | 'happy'
  | 'upbeat'
  | 'romantic'
  | 'dark'
  | 'focus'
  | 'dreamy'
  | 'party'
  | 'epic'

export type MoodIntensityPreference = 'subtle' | 'balanced' | 'dynamic'

export interface MoodProfile {
  mood: MoodCategory
  energy: number // 0.0 (calm) -> 1.0 (energetic)
  valence: number // 0.0 (dark/sad) -> 1.0 (bright/happy)
  tempo: number // 0.0 (slow) -> 1.0 (fast), normalized
  bpm?: number
  intensity: number // 0.0 -> 1.0
  atmosphere: string // e.g. "calm", "vibrant", "intimate", "electric"
  confidence: number // 0.0 -> 1.0
  calculatedAt?: number
  source?: 'metadata' | 'audio-features' | 'heuristic' | 'fallback'
}

export interface MoodVisualProfile {
  movementSpeed: number // Base wave and gradient motion speed multiplier (0.3 - 2.0)
  waveAmplitude: number // Base wave vertical amplitude multiplier (0.3 - 1.8)
  visualIntensity: number // Overall visual intensity multiplier (0.3 - 1.6)
  gradientSpeed: number // Ambient backdrop color drift speed multiplier (0.3 - 1.8)
  particleAmount: number // Active floating ambient particles count (12 - 72)
  particleSpeed: number // Ambient particle float velocity multiplier (0.3 - 2.0)
  glowIntensity: number // Canvas and CSS drop shadow / bloom multiplier (0.3 - 1.6)
  contrast: number // CSS contrast multiplier applied to ambient backdrop (0.85 - 1.35)
  saturation: number // CSS saturation multiplier applied to ambient backdrop (0.75 - 1.4)
  brightness: number // CSS brightness multiplier applied to ambient backdrop (0.75 - 1.25)
  transitionDuration: number // Duration in ms for environment morphing (500 - 1200ms)
  pulseStrength: number // Audio bass transient kick multiplier (0.1 - 1.6)
}

/**
 * 12 Canonical Handcrafted Visual Profiles
 * Tailored to match Sections 11–22 of the HeartTune Specification.
 */
export const BASE_MOOD_VISUAL_PROFILES: Record<MoodCategory, MoodVisualProfile> = {
  // 1. CHILL (Relaxed, smooth, gentle amplitude, long transitions)
  chill: {
    movementSpeed: 0.45,
    waveAmplitude: 0.55,
    visualIntensity: 0.5,
    gradientSpeed: 0.4,
    particleAmount: 20,
    particleSpeed: 0.45,
    glowIntensity: 0.6,
    contrast: 0.95,
    saturation: 0.9,
    brightness: 0.95,
    transitionDuration: 1100,
    pulseStrength: 0.35,
  },

  // 2. ENERGETIC (Dynamic, reactive waves, strong pulse, energetic particles)
  energetic: {
    movementSpeed: 1.45,
    waveAmplitude: 1.35,
    visualIntensity: 1.35,
    gradientSpeed: 1.35,
    particleAmount: 56,
    particleSpeed: 1.4,
    glowIntensity: 1.3,
    contrast: 1.15,
    saturation: 1.25,
    brightness: 1.12,
    transitionDuration: 650,
    pulseStrength: 1.35,
  },

  // 3. SAD (Subdued gradients, darker atmosphere, low amplitude, minimal particles)
  sad: {
    movementSpeed: 0.4,
    waveAmplitude: 0.45,
    visualIntensity: 0.42,
    gradientSpeed: 0.35,
    particleAmount: 14,
    particleSpeed: 0.35,
    glowIntensity: 0.45,
    contrast: 1.1,
    saturation: 0.78,
    brightness: 0.8,
    transitionDuration: 1150,
    pulseStrength: 0.25,
  },

  // 4. EMOTIONAL (Flowing waves, intimate glow, gentle transitions, cinematic)
  emotional: {
    movementSpeed: 0.6,
    waveAmplitude: 0.7,
    visualIntensity: 0.65,
    gradientSpeed: 0.55,
    particleAmount: 28,
    particleSpeed: 0.55,
    glowIntensity: 0.85,
    contrast: 1.05,
    saturation: 0.95,
    brightness: 0.92,
    transitionDuration: 950,
    pulseStrength: 0.55,
  },

  // 5. HAPPY (Lively gradients, brighter palette, higher saturation, positive energy)
  happy: {
    movementSpeed: 1.15,
    waveAmplitude: 1.05,
    visualIntensity: 1.1,
    gradientSpeed: 1.15,
    particleAmount: 48,
    particleSpeed: 1.1,
    glowIntensity: 1.15,
    contrast: 1.05,
    saturation: 1.3,
    brightness: 1.18,
    transitionDuration: 750,
    pulseStrength: 0.95,
  },

  // 6. UPBEAT (Rhythmic response, energetic movement, bright environment)
  upbeat: {
    movementSpeed: 1.3,
    waveAmplitude: 1.2,
    visualIntensity: 1.25,
    gradientSpeed: 1.25,
    particleAmount: 52,
    particleSpeed: 1.25,
    glowIntensity: 1.2,
    contrast: 1.1,
    saturation: 1.25,
    brightness: 1.15,
    transitionDuration: 700,
    pulseStrength: 1.2,
  },

  // 7. ROMANTIC (Warm palette glow, soft movement, smooth wave flow, sophisticated)
  romantic: {
    movementSpeed: 0.55,
    waveAmplitude: 0.65,
    visualIntensity: 0.6,
    gradientSpeed: 0.5,
    particleAmount: 24,
    particleSpeed: 0.5,
    glowIntensity: 0.8,
    contrast: 0.98,
    saturation: 1.15,
    brightness: 1.02,
    transitionDuration: 1000,
    pulseStrength: 0.45,
  },

  // 8. DARK (Deeper palette, strong contrast, controlled movement, subtle pulse)
  dark: {
    movementSpeed: 0.65,
    waveAmplitude: 0.85,
    visualIntensity: 0.8,
    gradientSpeed: 0.55,
    particleAmount: 18,
    particleSpeed: 0.6,
    glowIntensity: 0.7,
    contrast: 1.32,
    saturation: 0.88,
    brightness: 0.76,
    transitionDuration: 900,
    pulseStrength: 0.8,
  },

  // 9. FOCUS (Minimal movement, low visual intensity, slow gradients, high lyric readability)
  focus: {
    movementSpeed: 0.35,
    waveAmplitude: 0.4,
    visualIntensity: 0.35,
    gradientSpeed: 0.3,
    particleAmount: 12,
    particleSpeed: 0.3,
    glowIntensity: 0.4,
    contrast: 0.95,
    saturation: 0.85,
    brightness: 0.9,
    transitionDuration: 1200,
    pulseStrength: 0.2,
  },

  // 10. DREAMY (Atmospheric glow, gentle floating particles, smooth palette blending)
  dreamy: {
    movementSpeed: 0.5,
    waveAmplitude: 0.6,
    visualIntensity: 0.58,
    gradientSpeed: 0.45,
    particleAmount: 36,
    particleSpeed: 0.4,
    glowIntensity: 1.1,
    contrast: 0.88,
    saturation: 1.1,
    brightness: 1.04,
    transitionDuration: 1100,
    pulseStrength: 0.4,
  },

  // 11. PARTY (High energy, faster wave, stronger pulse, dynamic gradients)
  party: {
    movementSpeed: 1.6,
    waveAmplitude: 1.45,
    visualIntensity: 1.45,
    gradientSpeed: 1.5,
    particleAmount: 68,
    particleSpeed: 1.6,
    glowIntensity: 1.45,
    contrast: 1.2,
    saturation: 1.35,
    brightness: 1.2,
    transitionDuration: 550,
    pulseStrength: 1.5,
  },

  // 12. EPIC (Large slow waves, powerful transitions, strong bass response, cinematic glow)
  epic: {
    movementSpeed: 0.85,
    waveAmplitude: 1.4,
    visualIntensity: 1.25,
    gradientSpeed: 0.75,
    particleAmount: 44,
    particleSpeed: 0.85,
    glowIntensity: 1.35,
    contrast: 1.25,
    saturation: 1.15,
    brightness: 1.05,
    transitionDuration: 850,
    pulseStrength: 1.4,
  },
}

export const NEUTRAL_MOOD_PROFILE: MoodProfile = {
  mood: 'chill',
  energy: 0.5,
  valence: 0.5,
  tempo: 0.5,
  intensity: 0.5,
  atmosphere: 'balanced',
  confidence: 0.5,
  source: 'fallback',
}

export const DEFAULT_MOOD_VISUAL_PROFILE: MoodVisualProfile = {
  movementSpeed: 1.0,
  waveAmplitude: 1.0,
  visualIntensity: 1.0,
  gradientSpeed: 1.0,
  particleAmount: 40,
  particleSpeed: 1.0,
  glowIntensity: 1.0,
  contrast: 1.0,
  saturation: 1.0,
  brightness: 1.0,
  transitionDuration: 750,
  pulseStrength: 1.0,
}

// In-memory cache for ultra-fast lookup (0ms)
const moodCache = new Map<string, MoodProfile>()
const MOOD_STORAGE_KEY_PREFIX = 'hearttune_mood_v1:'

/**
 * Retrieves cached mood profile from memory or localStorage
 */
export function getCachedMood(trackId: string): MoodProfile | null {
  if (!trackId) return null
  if (moodCache.has(trackId)) {
    return moodCache.get(trackId)!
  }

  if (typeof window !== 'undefined') {
    try {
      const stored = localStorage.getItem(`${MOOD_STORAGE_KEY_PREFIX}${trackId}`)
      if (stored) {
        const parsed = JSON.parse(stored) as MoodProfile
        if (parsed && parsed.mood && typeof parsed.energy === 'number') {
          moodCache.set(trackId, parsed)
          return parsed
        }
      }
    } catch {
      // Safe catch
    }
  }

  return null
}

/**
 * Stores mood profile in memory and localStorage
 */
export function setCachedMood(trackId: string, profile: MoodProfile): void {
  if (!trackId || !profile) return
  moodCache.set(trackId, profile)

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(
        `${MOOD_STORAGE_KEY_PREFIX}${trackId}`,
        JSON.stringify(profile)
      )
    } catch {
      // Safe catch for storage quota limit
    }
  }
}

/**
 * Multi-lingual mood keyword dictionaries
 * Supports English, Hindi/Bollywood, Tamil, and Telugu musical keywords.
 */
interface MoodRule {
  mood: MoodCategory
  atmosphere: string
  energy: number
  valence: number
  regex: RegExp
  weight: number
}

const MOOD_RULES: MoodRule[] = [
  // PARTY / HIGH ENERGY CLUB
  {
    mood: 'party',
    atmosphere: 'electric',
    energy: 0.92,
    valence: 0.88,
    regex: /party|club|dj\b|remix|dance\s*mix|club\s*mix|dhol|bhangra|koothu|kuthu|dappankuthu|macha|tasakku|damaal|aaluma|edm\b|bass\s*boost/i,
    weight: 1.5,
  },
  // EPIC / CINEMATIC / MASS
  {
    mood: 'epic',
    atmosphere: 'cinematic',
    energy: 0.88,
    valence: 0.6,
    regex: /epic|theme|anthem|roar|mass|intro\s*theme|title\s*track|war\s*theme|beast\s*mode|badass|verithanam|naa\s*ready|tiger|jawani|singham|devara|salaar|kalki/i,
    weight: 1.4,
  },
  // ENERGETIC / UPBEAT POP
  {
    mood: 'energetic',
    atmosphere: 'dynamic',
    energy: 0.82,
    valence: 0.78,
    regex: /beat|groove|fast|rock|metal|energetic|power|kick|drive|vaathi|jalabulanjangu|arabic\s*kuthu|chellama|halamithi|dheera|pala\s*palakkura/i,
    weight: 1.3,
  },
  // UPBEAT / RHYTHMIC FUN
  {
    mood: 'upbeat',
    atmosphere: 'rhythmic',
    energy: 0.72,
    valence: 0.82,
    regex: /upbeat|rhythm|bounce|swing|catchy|fun\b|celebration|uthung|chumma|kavala|jimikki|rowdy|donu\s*donu|so\s*baby/i,
    weight: 1.25,
  },
  // HAPPY / JOYFUL
  {
    mood: 'happy',
    atmosphere: 'radiant',
    energy: 0.65,
    valence: 0.92,
    regex: /happy|joy|khushi|muskurahat|smile|sunshine|celebrate|penn\s*oruthi|kannazhaga|inayam|malare|aluma|kanave/i,
    weight: 1.2,
  },
  // ROMANTIC / LOVE
  {
    mood: 'romantic',
    atmosphere: 'warm',
    energy: 0.45,
    valence: 0.7,
    regex: /love|romantic|pyaar|dil\b|ishq|mohabbat|deewana|sanam|kaadhal|kadhal|anbe|uyire|priya|prema|valiba|mudhal\s*nee|ennodu|kanave|mehabooba|kesariya|tum\s*hi\s*ho/i,
    weight: 1.3,
  },
  // DREAMY / ETHEREAL
  {
    mood: 'dreamy',
    atmosphere: 'ethereal',
    energy: 0.35,
    valence: 0.65,
    regex: /dreamy|ethereal|ambient|cloud|floating|stars|moonlight|breeze|neelambari|mayakkam|nenjukkul|kannukkul|hosanna|vaseegara|aaruyire/i,
    weight: 1.2,
  },
  // FOCUS / INSTRUMENTAL
  {
    mood: 'focus',
    atmosphere: 'clear',
    energy: 0.28,
    valence: 0.55,
    regex: /focus|study|study\s*beats|lo-fi|lofi|instrumental|flute|piano|violin|veena|acoustic\s*guitar|meditation|sleep|peace/i,
    weight: 1.35,
  },
  // SAD / HEARTBREAK
  {
    mood: 'sad',
    atmosphere: 'melancholy',
    energy: 0.22,
    valence: 0.18,
    regex: /sad|dard|judai|bewafa|tanha|dard-e-dil|alvida|breakup|tears|pain|pirivu|valimai|kanneer|valikudhu|marakka|azhugai|pogathey|channa\s*mereya|agar\s*tum\s*saath|kabira/i,
    weight: 1.4,
  },
  // EMOTIONAL / DEEP
  {
    mood: 'emotional',
    atmosphere: 'intimate',
    energy: 0.38,
    valence: 0.35,
    regex: /emotional|heartfelt|soulful|unplugged|acoustic|ballad|nostalgia|yaad|yaadein|ninaivugal|thaaye|amma|kanavugal|dheivam|aradhya/i,
    weight: 1.2,
  },
  // DARK / INTENSE
  {
    mood: 'dark',
    atmosphere: 'shadowy',
    energy: 0.68,
    valence: 0.25,
    regex: /dark|shadow|intense|rage|anger|revenge|devil|villain|demon|thala|vikram|rolex|leo\s*bloody|monster|scary|haunted/i,
    weight: 1.3,
  },
  // CHILL / RELAXED
  {
    mood: 'chill',
    atmosphere: 'calm',
    energy: 0.3,
    valence: 0.58,
    regex: /chill|relax|breeze|mellow|easy|smooth|coffee|sunset|morning|evening|thendral|kaatru|ilayaraja\s*melody|poove|mouna/i,
    weight: 1.2,
  },
]

/**
 * Detects and normalizes the MoodProfile for a given Song.
 * Follows the signal priority:
 * 1. Authoritative metadata (if available in song object)
 * 2. Multi-lingual heuristic semantic analysis of title, album, artists, duration
 * 3. Fallback normalized neutral profile
 */
export function detectMoodProfile(song: Song): MoodProfile {
  if (!song || !song.id) {
    return { ...NEUTRAL_MOOD_PROFILE }
  }

  // Check cache first (0ms)
  const cached = getCachedMood(song.id)
  if (cached) {
    return cached
  }

  // 1. Authoritative metadata check if present on extended song objects
  const rawMeta = song as unknown as {
    mood?: string
    energy?: number
    valence?: number
    tempo?: number
    bpm?: number
    genre?: string
  }

  if (rawMeta.mood && typeof rawMeta.mood === 'string') {
    const normalizedKey = rawMeta.mood.toLowerCase().trim() as MoodCategory
    if (BASE_MOOD_VISUAL_PROFILES[normalizedKey]) {
      const energy = typeof rawMeta.energy === 'number' ? Math.max(0, Math.min(1, rawMeta.energy)) : 0.6
      const valence = typeof rawMeta.valence === 'number' ? Math.max(0, Math.min(1, rawMeta.valence)) : 0.6
      const tempo = typeof rawMeta.tempo === 'number' ? Math.max(0, Math.min(1, rawMeta.tempo)) : 0.5
      const profile: MoodProfile = {
        mood: normalizedKey,
        energy,
        valence,
        tempo,
        bpm: rawMeta.bpm,
        intensity: Math.max(0, Math.min(1, (energy * 0.7) + (tempo * 0.3))),
        atmosphere: getAtmosphereForMood(normalizedKey),
        confidence: 0.95,
        calculatedAt: Date.now(),
        source: 'metadata',
      }
      setCachedMood(song.id, profile)
      return profile
    }
  }

  // 2. High-precision Multi-lingual Heuristic Classification
  const name = song.name || ''
  const albumName = typeof song.album === 'string' ? song.album : song.album?.name || ''
  const artistNames = Array.isArray(song.artists?.primary)
    ? song.artists.primary.map((a) => (typeof a === 'string' ? a : a.name || '')).join(' ')
    : ''
  const fullText = `${name} ${albumName} ${artistNames}`.toLowerCase()

  let bestRule: MoodRule | null = null
  let maxScore = 0

  for (const rule of MOOD_RULES) {
    const matches = fullText.match(rule.regex)
    if (matches) {
      // Calculate score based on match count, length, and rule weight
      const score = (matches.length * 1.0) * rule.weight
      if (score > maxScore) {
        maxScore = score
        bestRule = rule
      }
    }
  }

  // Duration & tempo estimation heuristic
  const durationSec = song.duration || 210
  let estimatedTempo = 0.5 // Default moderate tempo (~110-120 BPM)
  if (durationSec > 0) {
    if (durationSec < 170) {
      // Shorter track tend to be fast/energetic pop or dance
      estimatedTempo = 0.75
    } else if (durationSec > 320) {
      // Longer tracks tend to be slow emotional ballads or epic compositions
      estimatedTempo = 0.35
    }
  }

  if (bestRule) {
    // Determine confidence based on match strength
    const confidence = Math.min(0.92, 0.68 + (maxScore * 0.08))
    const energy = bestRule.energy
    const valence = bestRule.valence
    const intensity = Math.max(0.1, Math.min(1.0, (energy * 0.65) + (estimatedTempo * 0.35)))

    const profile: MoodProfile = {
      mood: bestRule.mood,
      energy,
      valence,
      tempo: estimatedTempo,
      intensity,
      atmosphere: bestRule.atmosphere,
      confidence,
      calculatedAt: Date.now(),
      source: 'heuristic',
    }

    setCachedMood(song.id, profile)
    return profile
  }

  // 3. Fallback Heuristic when no explicit keywords matched
  // Estimate broad vibe from duration, year, and artist presence
  let fallbackMood: MoodCategory = 'chill'
  let fallbackEnergy = 0.5
  let fallbackValence = 0.55
  let fallbackAtmosphere = 'calm'

  if (durationSec < 180) {
    fallbackMood = 'upbeat'
    fallbackEnergy = 0.65
    fallbackValence = 0.7
    fallbackAtmosphere = 'rhythmic'
  } else if (durationSec > 300) {
    fallbackMood = 'emotional'
    fallbackEnergy = 0.4
    fallbackValence = 0.45
    fallbackAtmosphere = 'intimate'
  }

  const profile: MoodProfile = {
    mood: fallbackMood,
    energy: fallbackEnergy,
    valence: fallbackValence,
    tempo: estimatedTempo,
    intensity: (fallbackEnergy * 0.6) + (estimatedTempo * 0.4),
    atmosphere: fallbackAtmosphere,
    confidence: 0.45, // Honest lower confidence for fallback
    calculatedAt: Date.now(),
    source: 'fallback',
  }

  setCachedMood(song.id, profile)
  return profile
}

function getAtmosphereForMood(mood: MoodCategory): string {
  switch (mood) {
    case 'chill':
      return 'calm'
    case 'energetic':
      return 'dynamic'
    case 'sad':
      return 'melancholy'
    case 'emotional':
      return 'intimate'
    case 'happy':
      return 'radiant'
    case 'upbeat':
      return 'rhythmic'
    case 'romantic':
      return 'warm'
    case 'dark':
      return 'shadowy'
    case 'focus':
      return 'clear'
    case 'dreamy':
      return 'ethereal'
    case 'party':
      return 'electric'
    case 'epic':
      return 'cinematic'
    default:
      return 'balanced'
  }
}

/**
 * Returns the effective visual profile for a mood profile.
 * Incorporates:
 * 1. Confidence scaling (low confidence blends towards neutral profile so
 *    uncertain classifications never cause extreme visuals)
 * 2. Visual intensity preference ('subtle' | 'balanced' | 'dynamic')
 * 3. Smart Mood enable switch (if disabled, returns default profile)
 */
export function getEffectiveVisualProfile(
  profile: MoodProfile,
  preference: MoodIntensityPreference = 'balanced',
  smartMoodEnabled = true
): MoodVisualProfile {
  if (!smartMoodEnabled) {
    return { ...DEFAULT_MOOD_VISUAL_PROFILE }
  }

  const base = BASE_MOOD_VISUAL_PROFILES[profile.mood] || BASE_MOOD_VISUAL_PROFILES.chill
  const neutral = DEFAULT_MOOD_VISUAL_PROFILE

  // Confidence factor: clamp between 0.35 and 1.0
  const confidence = Math.max(0, Math.min(1, profile.confidence || 0.5))

  // Blend from neutral to base according to confidence
  const blended: MoodVisualProfile = {
    movementSpeed: lerp(neutral.movementSpeed, base.movementSpeed, confidence),
    waveAmplitude: lerp(neutral.waveAmplitude, base.waveAmplitude, confidence),
    visualIntensity: lerp(neutral.visualIntensity, base.visualIntensity, confidence),
    gradientSpeed: lerp(neutral.gradientSpeed, base.gradientSpeed, confidence),
    particleAmount: Math.round(lerp(neutral.particleAmount, base.particleAmount, confidence)),
    particleSpeed: lerp(neutral.particleSpeed, base.particleSpeed, confidence),
    glowIntensity: lerp(neutral.glowIntensity, base.glowIntensity, confidence),
    contrast: lerp(neutral.contrast, base.contrast, confidence),
    saturation: lerp(neutral.saturation, base.saturation, confidence),
    brightness: lerp(neutral.brightness, base.brightness, confidence),
    transitionDuration: Math.round(lerp(neutral.transitionDuration, base.transitionDuration, confidence)),
    pulseStrength: lerp(neutral.pulseStrength, base.pulseStrength, confidence),
  }

  // Adjust for user intensity preference:
  // 'subtle'  -> dampens extremes (0.75x intensity / amplitude / speed / pulse)
  // 'balanced'-> standard 1.0x
  // 'dynamic' -> enhances expression (1.25x for energetic / party / epic)
  if (preference === 'subtle') {
    blended.movementSpeed = Math.min(1.0, blended.movementSpeed * 0.8)
    blended.waveAmplitude = Math.min(0.9, blended.waveAmplitude * 0.75)
    blended.visualIntensity = Math.min(0.85, blended.visualIntensity * 0.75)
    blended.pulseStrength = Math.min(0.6, blended.pulseStrength * 0.5)
    blended.particleAmount = Math.round(blended.particleAmount * 0.7)
  } else if (preference === 'dynamic') {
    blended.movementSpeed *= 1.15
    blended.waveAmplitude *= 1.2
    blended.visualIntensity *= 1.18
    blended.pulseStrength *= 1.25
    blended.particleAmount = Math.min(72, Math.round(blended.particleAmount * 1.2))
  }

  return blended
}

/**
 * Linearly interpolates between two numbers
 */
function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * Math.max(0, Math.min(1, t))
}

/**
 * Smoothly interpolates between two MoodVisualProfiles for song-to-song transitions.
 * Ensures wave amplitude, movement speed, particles, glow, and contrast morph smoothly
 * without any visual popping.
 */
export function interpolateMoodVisualProfile(
  from: MoodVisualProfile,
  to: MoodVisualProfile,
  progress: number
): MoodVisualProfile {
  const t = Math.max(0, Math.min(1, progress))

  return {
    movementSpeed: lerp(from.movementSpeed, to.movementSpeed, t),
    waveAmplitude: lerp(from.waveAmplitude, to.waveAmplitude, t),
    visualIntensity: lerp(from.visualIntensity, to.visualIntensity, t),
    gradientSpeed: lerp(from.gradientSpeed, to.gradientSpeed, t),
    particleAmount: Math.round(lerp(from.particleAmount, to.particleAmount, t)),
    particleSpeed: lerp(from.particleSpeed, to.particleSpeed, t),
    glowIntensity: lerp(from.glowIntensity, to.glowIntensity, t),
    contrast: lerp(from.contrast, to.contrast, t),
    saturation: lerp(from.saturation, to.saturation, t),
    brightness: lerp(from.brightness, to.brightness, t),
    transitionDuration: Math.round(lerp(from.transitionDuration, to.transitionDuration, t)),
    pulseStrength: lerp(from.pulseStrength, to.pulseStrength, t),
  }
}

/**
 * Calculates mood compatibility between two MoodProfiles for Smart Mix ranking.
 * Evaluates:
 * 1. Energy compatibility (nearby energy levels receive higher scores)
 * 2. Valence alignment (compatible emotional character)
 * 3. Mood cluster affinity (e.g., chill ~ dreamy, party ~ energetic)
 * Returns a score between 0.0 and 1.0
 */
export function calculateMoodCompatibility(
  currentMood: MoodProfile,
  candidateMood: MoodProfile
): number {
  if (!currentMood || !candidateMood) return 0.5

  // 1. Energy proximity (max delta is 1.0)
  const energyDelta = Math.abs(currentMood.energy - candidateMood.energy)
  const energyScore = Math.max(0, 1.0 - energyDelta * 1.2) // Proximity within 0.3 gives > 0.64

  // 2. Valence proximity
  const valenceDelta = Math.abs(currentMood.valence - candidateMood.valence)
  const valenceScore = Math.max(0, 1.0 - valenceDelta * 1.0)

  // 3. Mood category cluster compatibility
  const clusterScore = getMoodClusterAffinity(currentMood.mood, candidateMood.mood)

  // Weighted combination: Energy (45%), Cluster (35%), Valence (20%)
  return (energyScore * 0.45) + (clusterScore * 0.35) + (valenceScore * 0.2)
}

/**
 * Returns affinity matrix score (0.0 - 1.0) between two mood categories.
 */
function getMoodClusterAffinity(a: MoodCategory, b: MoodCategory): number {
  if (a === b) return 1.0

  // Compatible clusters
  const clusters: Record<string, MoodCategory[]> = {
    calm: ['chill', 'dreamy', 'focus', 'romantic'],
    energetic: ['energetic', 'party', 'upbeat', 'epic'],
    emotional: ['sad', 'emotional', 'romantic'],
    happy: ['happy', 'upbeat', 'party'],
    intense: ['dark', 'epic', 'energetic'],
  }

  for (const group of Object.values(clusters)) {
    if (group.includes(a) && group.includes(b)) {
      return 0.85
    }
  }

  // Cross-cluster natural transitions (e.g. chill -> happy, emotional -> chill)
  if (
    (a === 'chill' && b === 'happy') ||
    (a === 'happy' && b === 'chill') ||
    (a === 'emotional' && b === 'chill') ||
    (a === 'upbeat' && b === 'energetic')
  ) {
    return 0.65
  }

  // Disjoint / abrupt transitions (e.g. party -> sad)
  if (
    (a === 'party' && b === 'sad') ||
    (a === 'sad' && b === 'party') ||
    (a === 'focus' && b === 'party')
  ) {
    return 0.2
  }

  return 0.45
}
