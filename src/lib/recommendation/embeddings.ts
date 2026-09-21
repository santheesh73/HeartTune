import type { Song } from '../../types'

export const EMBEDDING_DIM = 32

/**
 * Computes a deterministic 32-bit FNV-1a hash of a string.
 */
function fnv1a(str: string): number {
  let hash = 2166136261
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

/**
 * Normalizes a vector to unit length (Euclidean L2 norm).
 */
export function normalizeVector(vec: number[]): number[] {
  let norm = 0
  for (let i = 0; i < vec.length; i++) {
    norm += vec[i] * vec[i]
  }
  norm = Math.sqrt(norm)
  if (norm === 0) return new Array(vec.length).fill(0)
  return vec.map((v) => v / norm)
}

/**
 * Computes cosine similarity (dot product between two normalized vectors).
 */
export function cosineSimilarity(vecA: number[], vecB: number[]): number {
  if (vecA.length !== vecB.length) return 0
  let dot = 0
  for (let i = 0; i < vecA.length; i++) {
    dot += vecA[i] * vecB[i]
  }
  // Clamp between 0 and 1 for positive feature spaces
  return Math.max(0, Math.min(1, (dot + 1) / 2))
}

/**
 * Computes dot product between two vectors.
 */
export function dotProduct(vecA: number[], vecB: number[]): number {
  if (vecA.length !== vecB.length) return 0
  let dot = 0
  for (let i = 0; i < vecA.length; i++) {
    dot += vecA[i] * vecB[i]
  }
  return dot
}

/**
 * Extracts musical and semantic features from a song and projects into a 32-dimensional embedding vector.
 */
export function generateTrackEmbedding(song: Song): number[] {
  const vec = new Array(EMBEDDING_DIM).fill(0)

  // 1. Language features (dimensions 0-3)
  const lang = (song.language || 'hindi').toLowerCase()
  const langHash = fnv1a(lang)
  vec[langHash % 4] += 1.5

  // 2. Primary Artist features (dimensions 4-11)
  const primaryArtists = Array.isArray(song.artists?.primary) ? song.artists.primary : []
  primaryArtists.forEach((artist, idx) => {
    const artistName = typeof artist === 'string' ? artist : artist?.name || ''
    if (!artistName) return
    const artistHash = fnv1a(artistName.toLowerCase())
    const weight = 2.0 / (idx + 1)
    vec[4 + (artistHash % 8)] += weight
  })

  // 3. Album & Title semantic tokens (dimensions 12-23)
  const albumName = typeof song.album === 'string' ? song.album : song.album?.name || ''
  const textTokens = `${song.name || ''} ${albumName}`.toLowerCase().split(/\s+/)
  textTokens.forEach((token) => {
    if (!token) return
    const tokenHash = fnv1a(token)
    vec[12 + (tokenHash % 12)] += 0.8
  })

  // 4. Acoustic/energy heuristics based on duration, title keywords, and release year (dimensions 24-31)
  // High energy cues: dance, party, mix, beat, remix, mashup, dj, rap
  // Low energy / acoustic cues: unplugged, acoustic, lofi, chill, slow, sad, instrumental, flute
  const lowerName = (song.name || '').toLowerCase()
  const isHighEnergy = /dance|party|mix|beat|remix|mashup|dj|rap|fast|groove|club/i.test(lowerName)
  const isAcoustic = /unplugged|acoustic|lofi|chill|slow|sad|instrumental|flute|piano|lullaby/i.test(lowerName)
  const isRomantic = /love|romantic|pyaar|dil|ishq|mohabbat|kaadhal/i.test(lowerName)

  if (isHighEnergy) vec[24] += 2.0
  if (isAcoustic) vec[25] += 2.0
  if (isRomantic) vec[26] += 2.0

  // Duration heuristic (e.g. short tracks < 180s vs long tracks > 300s)
  const durationSec = song.duration || 210
  if (durationSec > 0) {
    const normDuration = Math.min(1, Math.max(0, (durationSec - 120) / 360)) // [120s, 480s]
    vec[27] += normDuration
  }

  // Release year freshness factor
  const year = parseInt(song.year || '2024', 10)
  if (!isNaN(year)) {
    const freshness = Math.max(0, Math.min(1, (year - 2000) / 26)) // 2000 to 2026
    vec[28] += freshness * 1.2
  }

  // Popularity heuristic (playCount if present)
  if (song.playCount && song.playCount > 0) {
    const logPlay = Math.log10(song.playCount + 1)
    vec[29] += Math.min(2.0, logPlay / 4)
  }

  return normalizeVector(vec)
}

/**
 * Projects a search query into the same 32-dimensional embedding space.
 */
export function generateQueryEmbedding(query: string): number[] {
  const vec = new Array(EMBEDDING_DIM).fill(0)
  const tokens = query.toLowerCase().split(/\s+/)

  tokens.forEach((token) => {
    if (!token) return
    const tokenHash = fnv1a(token)
    // Map text tokens into dimensions 4-23
    vec[4 + (tokenHash % 20)] += 1.0

    // Specific mood/language cues
    if (/hindi|bollywood/i.test(token)) vec[0] += 1.5
    if (/tamil|kollywood/i.test(token)) vec[1] += 1.5
    if (/telugu|tollywood/i.test(token)) vec[2] += 1.5
    if (/english|pop/i.test(token)) vec[3] += 1.5
    if (/party|dance|club|beat/i.test(token)) vec[24] += 1.8
    if (/chill|relax|acoustic|lofi/i.test(token)) vec[25] += 1.8
    if (/love|romantic/i.test(token)) vec[26] += 1.8
  })

  return normalizeVector(vec)
}

/**
 * Generates an aggregate user taste vector from an array of listened/liked tracks with optional weights.
 */
export function generateUserTasteVector(songs: Song[], weights?: number[]): number[] {
  if (!songs.length) return new Array(EMBEDDING_DIM).fill(0)

  const aggregate = new Array(EMBEDDING_DIM).fill(0)
  songs.forEach((song, i) => {
    const trackVec = generateTrackEmbedding(song)
    const weight = weights && weights[i] !== undefined ? weights[i] : 1.0
    for (let d = 0; d < EMBEDDING_DIM; d++) {
      aggregate[d] += trackVec[d] * weight
    }
  })

  return normalizeVector(aggregate)
}

/**
 * Approximate Nearest Neighbor (ANN) index for fast vector similarity search.
 */
export class VectorIndex<T> {
  private items: { id: string; vector: number[]; data: T }[] = []

  public add(id: string, vector: number[], data: T) {
    this.items.push({ id, vector, data })
  }

  public size(): number {
    return this.items.length
  }

  public search(queryVector: number[], topK = 100): { id: string; score: number; data: T }[] {
    const scored = this.items.map((item) => ({
      id: item.id,
      score: cosineSimilarity(queryVector, item.vector),
      data: item.data,
    }))

    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, topK)
  }
}
