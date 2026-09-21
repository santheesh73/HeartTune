import type { Song } from '../../types'
import type { LexicalScoreBreakdown } from './types'

/**
 * Computes Damerau-Levenshtein distance between two strings with transposition support.
 */
export function damerauLevenshteinDistance(a: string, b: string): number {
  const al = a.length
  const bl = b.length
  if (al === 0) return bl
  if (bl === 0) return al

  const matrix: number[][] = []
  for (let i = 0; i <= al; i++) {
    matrix[i] = [i]
  }
  for (let j = 0; j <= bl; j++) {
    matrix[0][j] = j
  }

  for (let i = 1; i <= al; i++) {
    for (let j = 1; j <= bl; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1, // deletion
        matrix[i][j - 1] + 1, // insertion
        matrix[i - 1][j - 1] + cost // substitution
      )

      if (
        i > 1 &&
        j > 1 &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1]
      ) {
        matrix[i][j] = Math.min(matrix[i][j], matrix[i - 2][j - 2] + cost) // transposition
      }
    }
  }

  return matrix[al][bl]
}

/**
 * Computes fuzzy similarity score in [0, 1] based on normalized Levenshtein distance.
 */
export function fuzzySimilarity(strA: string, strB: string): number {
  const s1 = strA.trim().toLowerCase()
  const s2 = strB.trim().toLowerCase()
  if (s1 === s2) return 1.0
  const maxLen = Math.max(s1.length, s2.length)
  if (maxLen === 0) return 1.0

  const dist = damerauLevenshteinDistance(s1, s2)
  return Math.max(0, 1 - dist / maxLen)
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
}

/**
 * Calculates BM25-inspired lexical relevance for a text field given search query tokens.
 */
function scoreField(
  fieldTokens: string[],
  queryTokens: string[],
  fieldWeight: number
): { score: number; exact: boolean; prefix: boolean; fuzzy: number } {
  if (!fieldTokens.length || !queryTokens.length) {
    return { score: 0, exact: false, prefix: false, fuzzy: 0 }
  }

  const queryStr = queryTokens.join(' ')
  const fieldStr = fieldTokens.join(' ')

  const isExact = fieldStr === queryStr
  const isPrefix = fieldStr.startsWith(queryStr) || fieldTokens.some((t) => t.startsWith(queryStr))

  // Token matching & BM25 TF saturation
  let tokenMatches = 0
  let fuzzyTotal = 0

  queryTokens.forEach((qTok) => {
    let bestFuzzy = 0
    let matched = false

    for (const fTok of fieldTokens) {
      if (fTok === qTok) {
        tokenMatches += 1.0
        bestFuzzy = 1.0
        matched = true
        break
      } else if (fTok.startsWith(qTok)) {
        tokenMatches += 0.8
        bestFuzzy = Math.max(bestFuzzy, 0.9)
        matched = true
      } else {
        const sim = fuzzySimilarity(fTok, qTok)
        if (sim >= 0.75) {
          bestFuzzy = Math.max(bestFuzzy, sim)
        }
      }
    }

    if (!matched && bestFuzzy >= 0.75) {
      fuzzyTotal += bestFuzzy
    }
  })

  // BM25 term frequency saturation: TF / (TF + k1 * (1 - b + b * (docLen / avgDocLen)))
  const k1 = 1.2
  const b = 0.75
  const docLen = fieldTokens.length
  const avgDocLen = 4.0
  const tf = tokenMatches
  const bm25Tf = tf > 0 ? (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (docLen / avgDocLen))) : 0

  let rawScore = bm25Tf * fieldWeight
  if (isExact) rawScore += fieldWeight * 2.0
  if (isPrefix) rawScore += fieldWeight * 1.0
  rawScore += fuzzyTotal * (fieldWeight * 0.5)

  return {
    score: rawScore,
    exact: isExact,
    prefix: isPrefix,
    fuzzy: fuzzyTotal,
  }
}

/**
 * Performs Multi-field Lexical Search scoring on a track:
 * - Title: weight 4.0
 * - Artist: weight 2.5
 * - Album: weight 1.5
 * - Genre/Language: weight 1.0
 * - Lyrics snippet: weight 1.0
 */
export function scoreTrackLexical(
  song: Song,
  query: string
): { lexicalScore: number; breakdown: LexicalScoreBreakdown } {
  const queryTokens = tokenize(query)
  if (!queryTokens.length) {
    return {
      lexicalScore: 0,
      breakdown: {
        exactMatchScore: 0,
        prefixMatchScore: 0,
        tokenOverlapScore: 0,
        fuzzyMatchScore: 0,
        fieldWeights: { title: 4.0, artist: 2.5, album: 1.5, genre: 1.0, lyrics: 1.0 },
        totalLexicalScore: 0,
      },
    }
  }

  const titleTokens = tokenize(song.name || '')
  const rawSong = song as unknown as Record<string, unknown>
  const artistNames = Array.isArray(song.artists?.primary)
    ? song.artists.primary.map((a) => (typeof a === 'string' ? a : a?.name || '')).filter(Boolean).join(' ')
    : typeof rawSong.artists === 'string'
    ? rawSong.artists
    : ''
  const artistTokens = tokenize(artistNames)
  const albumName = typeof song.album === 'string' ? song.album : song.album?.name || ''
  const albumTokens = tokenize(albumName)
  const genreTokens = tokenize(`${song.language || ''} ${song.type || ''}`)
  const lyricsSnippet = (song as Song & { lyrics_snippet?: string }).lyrics_snippet || ''
  const lyricsTokens = tokenize(lyricsSnippet)

  const titleRes = scoreField(titleTokens, queryTokens, 4.0)
  const artistRes = scoreField(artistTokens, queryTokens, 2.5)
  const albumRes = scoreField(albumTokens, queryTokens, 1.5)
  const genreRes = scoreField(genreTokens, queryTokens, 1.0)
  const lyricsRes = scoreField(lyricsTokens, queryTokens, 1.0)

  const totalRaw =
    titleRes.score +
    artistRes.score +
    albumRes.score +
    genreRes.score +
    lyricsRes.score

  // Exact match bonus across title or artist
  let exactMatchScore = 0
  if (titleRes.exact) exactMatchScore += 4.0
  if (artistRes.exact) exactMatchScore += 2.5

  let prefixMatchScore = 0
  if (titleRes.prefix) prefixMatchScore += 2.0
  if (artistRes.prefix) prefixMatchScore += 1.0

  const fuzzyMatchScore =
    titleRes.fuzzy + artistRes.fuzzy + albumRes.fuzzy

  const tokenOverlapScore =
    titleRes.score + artistRes.score + albumRes.score

  // Normalize to [0, 1] with a realistic ceiling of 20.0
  const normalizedLexical = Math.min(1.0, totalRaw / 20.0)

  return {
    lexicalScore: normalizedLexical,
    breakdown: {
      exactMatchScore,
      prefixMatchScore,
      tokenOverlapScore,
      fuzzyMatchScore,
      fieldWeights: {
        title: 4.0,
        artist: 2.5,
        album: 1.5,
        genre: 1.0,
        lyrics: 1.0,
      },
      totalLexicalScore: normalizedLexical,
    },
  }
}
