/**
 * HeartTune Tamil to Tanglish Transliteration Engine
 *
 * Implements high-quality, colloquial, and readable Tanglish (Latin-script Tamil)
 * specifically designed for music lyrics.
 *
 * Standards:
 * - Natural phonetic conventions rather than academic diacritics (e.g. 'Nee en uyire', not 'nī eṉ uyirē')
 * - Contextual phonetic realization (intervocalic soft consonants: d, g, dh, etc.)
 * - Perfect preservation of non-Tamil text, code-switching (e.g. 'Baby'), punctuation, and timestamps
 * - 1:1 line mapping and emotion/intent preservation
 */

// Independent vowels (Uyir ezhuthu)
const INDEPENDENT_VOWELS: Record<string, string> = {
  '\u0B85': 'a',   // அ
  '\u0B86': 'aa',  // ஆ
  '\u0B87': 'i',   // இ
  '\u0B88': 'ee',  // ஈ
  '\u0B89': 'u',   // உ
  '\u0B8A': 'oo',  // ஊ
  '\u0B8E': 'e',   // எ
  '\u0B8F': 'e',   // ஏ
  '\u0B90': 'ai',  // ஐ
  '\u0B92': 'o',   // ஒ
  '\u0B93': 'o',   // ஓ
  '\u0B94': 'au',  // ஔ
}

// Dependent vowel signs (Kuriyeedu)
const VOWEL_SIGNS: Record<string, string> = {
  '\u0BBE': 'aa',  // ா
  '\u0BBF': 'i',   // ி
  '\u0BC0': 'ee',  // ீ
  '\u0BC1': 'u',   // ு
  '\u0BC2': 'oo',  // ூ
  '\u0BC6': 'e',   // ெ
  '\u0BC7': 'e',   // ே
  '\u0BC8': 'ai',  // ை
  '\u0BCA': 'o',   // ொ
  '\u0BCB': 'o',   // ோ
  '\u0BCC': 'au',  // ௌ
}

const PULLI = '\u0BCD' // ் Virama / Pulli
const AYTHAM = '\u0B83' // ஃ

// Common word dictionary for instant natural colloquial accuracy
const COLLOQUIAL_WORD_MAP: Record<string, string> = {
  'நீ': 'nee',
  'என்': 'en',
  'உயிரே': 'uyire',
  'உயிர்': 'uyir',
  'காதல்': 'kaadhal',
  'காதலே': 'kaadhale',
  'காதலி': 'kaadhali',
  'காதலன்': 'kaadhalan',
  'நான்': 'naan',
  'நீதான்': 'neethaan',
  'உன்னை': 'unnai',
  'என்னை': 'ennai',
  'இல்லாமல்': 'illaamal',
  'என்னால்': 'ennaal',
  'உன்னால்': 'unnaal',
  'வாழ': 'vaazha',
  'முடியாது': 'mudiyaadhu',
  'போகாதே': 'pogaadhe',
  'விட்டுப்': 'vittup',
  'விட்டு': 'vittu',
  'காதலிக்கிறேன்': 'kaadhalikkiren',
  'பார்க்கிறேன்': 'paarkkiren',
  'நினைக்கிறேன்': 'ninaikkiren',
  'தெரியும்': 'theriyum',
  'தெரியாது': 'theriyaadhu',
  'வேண்டும்': 'vendum',
  'வேண்டாம்': 'vendaam',
  'மனசு': 'manasu',
  'மனதில்': 'manadhil',
  'கண்கள்': 'kangal',
  'கண்ணில்': 'kannil',
  'கண்ணே': 'kanne',
  'அன்பே': 'anbe',
  'செல்லமே': 'sellame',
  'மழை': 'mazhai',
  'வானம்': 'vaanam',
  'பூவே': 'poove',
  'தமிழ்': 'tamil',
  'தமிழா': 'tamizha',
}

interface TamilSyllable {
  consonant?: string
  vowel?: string
  isPureConsonant?: boolean
  raw: string
}

function parseTamilWord(word: string): TamilSyllable[] {
  const syllables: TamilSyllable[] = []
  let i = 0

  while (i < word.length) {
    const char = word[i]
    const nextChar = i + 1 < word.length ? word[i + 1] : ''

    // 1. Aytham
    if (char === AYTHAM) {
      syllables.push({ raw: char, consonant: 'h' })
      i++
      continue
    }

    // 2. Independent vowel
    if (INDEPENDENT_VOWELS[char]) {
      syllables.push({
        raw: char,
        vowel: INDEPENDENT_VOWELS[char],
      })
      i++
      continue
    }

    // 3. Consonants
    if (isTamilConsonant(char)) {
      if (nextChar === PULLI) {
        // Pure consonant with pulli (e.g. க், ன், ல், த்)
        syllables.push({
          raw: char + nextChar,
          consonant: char,
          isPureConsonant: true,
        })
        i += 2
        continue
      } else if (VOWEL_SIGNS[nextChar]) {
        // Consonant + dependent vowel (e.g. கா, நீ, பூ)
        syllables.push({
          raw: char + nextChar,
          consonant: char,
          vowel: VOWEL_SIGNS[nextChar],
        })
        i += 2
        continue
      } else {
        // Inherent 'a' vowel (e.g. க -> ka)
        syllables.push({
          raw: char,
          consonant: char,
          vowel: 'a',
        })
        i++
        continue
      }
    }

    // Non-Tamil characters (English, numbers, symbols)
    syllables.push({ raw: char })
    i++
  }

  return syllables
}

function isTamilConsonant(char: string): boolean {
  const code = char.charCodeAt(0)
  return (code >= 0x0B95 && code <= 0x0BB9)
}

/**
 * Maps a Tamil consonant to its natural Tanglish Latin equivalent,
 * intelligently taking into account position (initial vs intervocalic vs doubled).
 */
function getConsonantPhonetic(
  consonant: string,
  index: number,
  prevSyllable?: TamilSyllable,
  isPure?: boolean
): string {
  const isInitial = index === 0

  switch (consonant) {
    case '\u0B95': // க
      if (isPure) return 'k'
      if (prevSyllable?.consonant === '\u0B95' && prevSyllable.isPureConsonant) return 'k' // க் + க -> kk
      if (prevSyllable?.consonant === '\u0B99' && prevSyllable.isPureConsonant) return 'g' // ங் + க -> ng
      return isInitial ? 'k' : 'g'

    case '\u0B99': // ங
      return 'ng'

    case '\u0B9A': // ச
      if (isPure) return 's'
      if (prevSyllable?.consonant === '\u0B9A' && prevSyllable.isPureConsonant) return 'ch' // ச் + ச -> cch / ch
      if (prevSyllable?.consonant === '\u0B9E' && prevSyllable.isPureConsonant) return 'j' // ஞ் + ச -> nj
      return isInitial ? 's' : 's'

    case '\u0B9C': // ஜ (Grantha)
      return 'j'

    case '\u0B9E': // ஞ
      return 'nj'

    case '\u0B9F': // ட
      if (isPure) return 't'
      if (prevSyllable?.consonant === '\u0B9F' && prevSyllable.isPureConsonant) return 't' // ட் + ட -> tt
      return isInitial ? 't' : 'd' // e.g. படம் -> padam, பாட்டு -> paattu

    case '\u0BA3': // ண
      return 'n'

    case '\u0BA4': // த
      if (isPure) return 'th'
      if (prevSyllable?.consonant === '\u0BA4' && prevSyllable.isPureConsonant) return 'th' // த் + த -> ththa / tha
      if (prevSyllable?.consonant === '\u0BA8' && prevSyllable.isPureConsonant) return 'dh' // ந் + த -> ndh
      return isInitial ? 'th' : 'dh' // e.g. காதல் -> kaadhal, தா -> thaa, நீதான் -> neethaan

    case '\u0BA8': // ந
    case '\u0BA9': // ன
      return 'n'

    case '\u0BAA': // ப
      if (isPure) return 'p'
      if (prevSyllable?.consonant === '\u0BAA' && prevSyllable.isPureConsonant) return 'p' // ப் + ப -> pp
      if (prevSyllable?.consonant === '\u0BAE' && prevSyllable.isPureConsonant) return 'b' // ம் + ப -> mb
      return isInitial ? 'p' : 'b' // e.g. பாடல் -> paadal, அன்பே -> anbe

    case '\u0BAE': // ம
      return 'm'

    case '\u0BAF': // ய
      return 'y'

    case '\u0BB0': // ர
      return 'r'

    case '\u0BB1': // ற
      if (isPure) return 't' // e.g. காற்று -> kaatru
      if (prevSyllable?.consonant === '\u0BB1' && prevSyllable.isPureConsonant) return 'tr' // ற் + ற -> ttr / tr
      return 'r'

    case '\u0BB2': // ல
    case '\u0BB3': // ள
      return 'l'

    case '\u0BB4': // ழ
      return 'zh'

    case '\u0BB5': // வ
      return 'v'

    case '\u0BB6': // ஶ
    case '\u0BB7': // ஷ
      return 'sh'

    case '\u0BB8': // ஸ
      return 's'

    case '\u0BB9': // ஹ
      return 'h'

    default:
      return ''
  }
}

/**
 * Transliterates a single Tamil word into natural Tanglish.
 */
function transliterateTamilWord(word: string, isFirstWordInSentence = false): string {
  if (!word) return ''

  // Clean punctuation from word for lookup
  const cleanWord = word.replace(/[.,/#!$%^&*;:{}=\-_`~()?"'♪]/g, '')
  if (COLLOQUIAL_WORD_MAP[cleanWord]) {
    const tanglish = COLLOQUIAL_WORD_MAP[cleanWord]
    const replaced = word.replace(cleanWord, tanglish)
    return isFirstWordInSentence
      ? replaced.charAt(0).toUpperCase() + replaced.slice(1)
      : replaced
  }

  const syllables = parseTamilWord(word)
  let result = ''

  for (let i = 0; i < syllables.length; i++) {
    const syl = syllables[i]
    const prevSyl = i > 0 ? syllables[i - 1] : undefined

    if (syl.consonant) {
      const c = getConsonantPhonetic(syl.consonant, i, prevSyl, syl.isPureConsonant)
      result += c
      if (!syl.isPureConsonant && syl.vowel) {
        result += syl.vowel
      }
    } else if (syl.vowel) {
      result += syl.vowel
    } else {
      result += syl.raw
    }
  }

  // Capitalize sentence-initial word
  if (isFirstWordInSentence && result.length > 0) {
    result = result.charAt(0).toUpperCase() + result.slice(1)
  }

  return result
}

/**
 * Detects if a text contains Tamil Unicode characters.
 */
export function containsTamilScript(text: string): boolean {
  if (!text) return false
  return /[\u0B80-\u0BFF]/.test(text)
}

/**
 * Transliterates Tamil text into natural Tanglish (Latin-script Tamil).
 * Preserves code-switching, punctuation, musical markers, and line structures.
 *
 * Examples:
 * - "நீ என் உயிரே" -> "Nee en uyire"
 * - "என் காதல்" -> "En kaadhal"
 * - "நான் உன்னை காதலிக்கிறேன்" -> "Naan unnai kaadhalikkiren"
 * - "உன்னை இல்லாமல் என்னால் வாழ முடியாது" -> "Unnai illaamal ennaal vaazha mudiyaadhu"
 * - "Baby, நீ என்னை விட்டுப் போகாதே" -> "Baby, nee ennai vittup pogaadhe"
 */
export function tamilToTanglish(text: string): string {
  if (!text || typeof text !== 'string') return ''

  // Preserve musical symbols alone
  const trimmed = text.trim()
  if (trimmed === '♪' || trimmed === '♫' || trimmed === '') {
    return text
  }

  // Process word-by-word while preserving whitespace and punctuation boundaries
  const tokens = text.split(/(\s+|[,.!?;:—–"()[\]{}♪]+)/)

  let isFirstWord = true
  const resultTokens = tokens.map((token) => {
    if (!token) return ''

    // If whitespace or punctuation, preserve
    if (/^(\s+|[,.!?;:—–"()[\]{}♪]+)$/.test(token)) {
      if (/[.!?\n]/.test(token)) {
        isFirstWord = true
      }
      return token
    }

    // If token contains Tamil characters, transliterate
    if (containsTamilScript(token)) {
      const transliterated = transliterateTamilWord(token, isFirstWord)
      isFirstWord = false
      return transliterated
    }

    // Otherwise (English words like 'Baby', 'Love', 'DJ', numbers, etc.), preserve as-is!
    isFirstWord = false
    return token
  })

  return resultTokens.join('')
}
