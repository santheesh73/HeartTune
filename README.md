# 🎵 HeartTune

> **Feel the Beat. Love the Music.**

[![Next.js](https://img.shields.io/badge/Next.js-16.3-black?style=flat-square&logo=next.js)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19.2-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.0+-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL-3ECF8E?style=flat-square&logo=supabase&logoColor=white)](https://supabase.com/)
[![Upstash Redis](https://img.shields.io/badge/Upstash-Redis-00E599?style=flat-square&logo=redis&logoColor=white)](https://upstash.com/)
[![Tests](https://img.shields.io/badge/Tests-90%20passing-brightgreen?style=flat-square)](tests/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](LICENSE)

**HeartTune** is a modern, high-performance, full-stack music streaming Progressive Web Application (PWA) inspired by leading music platforms like Spotify and Apple Music. Built with **Next.js 16 (Turbopack)**, **React 19**, **TypeScript**, and **Supabase**, HeartTune delivers a lightning-fast listening experience with instant playback transitions, an intelligent two-stage recommendation funnel, curated artist and genre mixes, and a rich dark-mode glassmorphic interface tailored for both desktop and mobile devices.

---

## ✨ Key Features

### 🎧 Seamless Playback Engine

- **Synchronous Fast-Path Transition**: Zero-delay song transitions with pre-resolved audio streams (`getFastTrackUrl`) and seamless autoplay without audio-context dropouts.
- **Proactive Next-Track Preloading**: Resolves the stream URLs for up to 3 upcoming tracks in the queue ahead of time.
- **Lock-Screen & MediaSession Integration**: Full lock-screen artwork, scrubbing, track skip, and persistent system notification controls.
- **Smart Queue Management**: Intuitive queue panel with drag, reorder, auto-next, shuffle, and repeat modes.
- **Interactive Lyrics Panel**: Synchronized lyrics view with responsive expand-to-fullscreen presentation.

### 🌐 Adaptive Multi-Language Experience

- **Dynamic Language Switcher**: Switch on-the-fly between **All Languages**, **Tamil (தமிழ்)**, **Hindi (हिंदी)**, **Telugu (తెలుగు)**, **Malayalam (മലയാളം)**, **Kannada (ಕನ್ನಡ)**, **Punjabi (ਪੰਜਾਬੀ)**, and **English**.
- **Responsive Dual-Mode Layout**:
  - **Desktop Screen**: Locked hero header with seamless greeting (`Good morning / afternoon / evening`) and inline language selector.
  - **Mobile Screen**: Pixel-perfect sticky topbar with glassmorphic language pill and user profile avatar sharing an exact 32px vertical centerline, leaving the greeting section completely clean and uncrowded.
- **Instant Feed Invalidation**: Switching languages automatically refreshes recommendations, genre feeds, and artist albums with Redis cache invalidation.

### 🎼 Curated & Personalized Playlists

- **Artist Essentials**: Dedicated curated collections for **Rockstar Anirudh**, **A.R. Rahman Classics**, **Sai Abhyankkar Hits**, **Hiphop Tamizha**, **G.V. Prakash Melodies**, and **Maestro Ilaiyaraaja**.
- **Genre & Mood Mixes**: Handcrafted playlists for **Mass Kuthu Songs**, **Soulful Melodies**, **Love Hits**, **Trending Now**, **Chill Vibes**, **Workout Mix**, and **Party Mix**.
- **Home "Your Playlists" Carousel**: Interactive horizontal slider positioned right after Trending Songs for quick access.
- **Library Category Filtering**: Filter your music collection instantly by *All*, *Artists*, *Genres & Moods*, or *Created by You*.
- **User Playlists**: Create, customize, edit, and organize personal public and private playlists with Supabase PostgreSQL.

### 🔍 Advanced Search Experience

- **Spotify-Style Entity Tabs**: Filter search results seamlessly across *All*, *Songs*, *Artists*, *Albums*, and *Playlists*.
- **Multi-Field Lexical & Fuzzy Search**: BM25 relevance scoring and Damerau-Levenshtein typo tolerance for misspelled artist names and titles.
- **Confidence-Scored Top Result Hero**: Instant high-relevance card for exact artist, album, or song matches.
- **Recent Search History**: Fast-access cached recent search queries with direct play support.

### 🧠 Two-Stage Recommendation Engine & Deduplication

- **Multi-Source Candidate Generation**: Concurrently queries 5 specialized sources:
  1. *Collaborative Filtering* (vector dot product matching)
  2. *Content Similarity* (recent track taste profile)
  3. *Playlist Co-occurrence* (graph association)
  4. *Time-Decayed Trending* (recency-weighted popularity)
  5. *Sequential Next-Track* (Markov transition chains)
- **Strict Cross-Section Deduplication**: Eliminates repetitive tracks across Home feed carousels while guaranteeing every section is completely filled via candidate pool backfilling.
- **Studio Version Preference**: Prioritizes original studio tracks over remixes, karaoke, and live bootlegs.

### 🖼️ Resilient Artwork Pipeline

- **Multi-Tiered Fallback Resolution**: High-definition catalog images (`500x500`) automatically fall back to local Next.js server proxy (`/api/artwork`), global CDN mirror (`wsrv.nl`), and themed SVG vector fallbacks.
- **Zero Broken Placeholders**: Prevents broken native browser image icons or premature placeholder drops.

### 📱 Progressive Web App (PWA) & Offline Readiness

- **Installable Experience**: Installable as a native-feeling app on iOS, Android, macOS, and Windows.
- **Offline Storage**: Preserves song metadata, album covers, and user playlists via IndexedDB (`hearttune-downloads`) and CacheStorage (`hearttune-images-v3`).

---

## 🛠 Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Framework** | [Next.js 16](https://nextjs.org/) (App Router, Turbopack, Serverless API Routes) |
| **UI Library** | [React 19](https://react.dev/), [Framer Motion](https://www.framer.com/motion), [Lucide React](https://lucide.dev/) |
| **Language** | [TypeScript](https://www.typescriptlang.org/) (Strict Mode) |
| **Styling** | Vanilla CSS, Tailored HSL Design Tokens, Glassmorphism, Responsive Dark Mode |
| **Database & Auth** | [Supabase](https://supabase.com/) (PostgreSQL, Row Level Security, Auth) |
| **Caching & Rate Limiting** | [Upstash Redis](https://upstash.com/) (Token bucket rate limiting, TTL caching) |
| **Catalog API** | JioSaavn API Proxy with circuit-breaker fallback |
| **Monitoring** | [Sentry](https://sentry.io/) (Error telemetry & performance tracking) |
| **Deployment** | [Vercel](https://vercel.com/) |

---

## 📂 Project Structure

```text
HeartWave/
├── public/              # Static assets, PWA manifest, service worker, icons
├── src/
│   ├── api/             # JioSaavn catalog API clients and request wrappers
│   ├── app/             # Next.js App Router endpoints & API proxy routes
│   │   ├── api/         # /api/artwork, /api/home, /api/search, /api/redis, etc.
│   │   └── layout.tsx   # Root layout and global providers
│   ├── components/      # Reusable UI components
│   │   ├── ArtworkImage.tsx       # Multi-tiered resilient image loader
│   │   ├── LanguageChanger.tsx    # Multi-language selector dropdown
│   │   ├── Layout.tsx             # Responsive shell (Desktop sidebar & Mobile topbar)
│   │   ├── PlayerBar.tsx          # Persistent audio player & lock-screen media controls
│   │   ├── SectionSlider.tsx      # Smooth horizontal carousel slider
│   │   ├── YourPlaylistsSection.tsx # Home playlists carousel
│   │   └── ...
│   ├── context/         # React Context (PlayerContext, LibraryContext, LanguageContext, etc.)
│   ├── hooks/           # Custom hooks (useAuth, usePlaylists, useIsMobile, etc.)
│   ├── lib/             # Recommendation funnel, deduplication, search algorithms, security
│   │   ├── recommendation/  # 5-source candidate generator, ranking, deduplication
│   │   ├── search/          # BM25 lexical search, semantic search, search merger
│   │   └── utils/           # Artwork candidates, formatting, text helpers
│   ├── services/        # Recommendation service, playlist service, cache services
│   ├── types/           # Core TypeScript interfaces (Song, Album, Playlist, User)
│   └── views/           # Page views (Home, Library, Search, PlaylistDetail, Artist, Profile)
├── tests/               # Automated test suite (90 unit and integration tests)
├── next.config.mjs      # Next.js configuration, security headers, image optimization
└── package.json         # Scripts and dependencies
```

---

## ⚙️ Getting Started

### Prerequisites

- **Node.js**: `18.18+` or `20+`
- **Package Manager**: `npm`, `pnpm`, or `yarn`

### Installation

1. **Clone the repository**

   ```bash
   git clone https://github.com/santheesh73/HeartTune.git
   cd HeartTune
   ```

2. **Install dependencies**

   ```bash
   npm install
   ```

3. **Configure environment variables**

   Copy the example environment file:

   ```bash
   cp .env.example .env.local
   ```

   Update `.env.local` with your configuration:

   ```env
   # Supabase Configuration
   NEXT_PUBLIC_SUPABASE_URL=https://your-project-id.supabase.co
   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=your-anon-publishable-key

   # Application Base URL
   NEXT_PUBLIC_SITE_URL=http://localhost:3000

   # Catalog API Origin & Proxy
   NEXT_PUBLIC_SAAVN_API_URL=https://saavn.sumit.co
   NEXT_PUBLIC_API_BASE_URL=/api

   # Rate Limiting & Cache (Upstash Redis)
   UPSTASH_REDIS_REST_URL=https://your-upstash-instance.upstash.io
   UPSTASH_REDIS_REST_TOKEN=your-upstash-token
   RATE_LIMIT_REDIS_PREFIX=cache:rate-limit
   RATE_LIMIT_FAIL_CLOSED=false

   # Sentry Telemetry (Optional)
   NEXT_PUBLIC_SENTRY_DSN=
   ```

4. **Start the local development server**

   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## 📜 Available Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Starts Next.js development server with Turbopack on `http://localhost:3000` |
| `npm run build` | Compiles the production bundle with Next.js |
| `npm run start` | Runs the compiled production server |
| `npm run test` | Executes the automated test suite (90 tests across all core systems) |
| `npm run typecheck` | Validates TypeScript types across the entire project (`tsc --noEmit`) |
| `npm run lint` | Runs ESLint to check for formatting and code quality issues |
| `npm run security:audit` | Scans dependencies for known security vulnerabilities |

---

## 🧪 Testing & Quality Assurance

HeartTune maintains an automated test suite containing **90 passing tests** across 12 test suites:

```bash
# Run all unit and integration tests
npm run test

# Run TypeScript typecheck
npm run typecheck

# Run linter
npm run lint
```

### Verified Test Areas

- ✅ **Playback & Fast-Path Transitions**: Audio element reuse, synchronous playback URL resolution, MediaSession lock-screen actions.
- ✅ **Home Feed & Deduplication**: Canonical song grouping, cross-section deduplication, full section target-size backfill guarantee.
- ✅ **Two-Stage Recommendation Engine**: 5 concurrent candidate generation streams, ranking weights, diversity penalty, cold-start adaptation.
- ✅ **Search Engine**: BM25 scoring, Damerau-Levenshtein typo tolerance, Spotify-style entity tabs, top result scoring.
- ✅ **Artwork Pipeline**: Multi-tiered URL candidates, image proxy headers, CacheStorage service worker caching.
- ✅ **Security & Middleware**: Upstash Redis token-bucket rate limiting, protected route enforcement, Supabase RLS policies.

---

## 🚀 Deployment

HeartTune is optimized for zero-config deployment on [Vercel](https://vercel.com/):

1. Push your code to your GitHub repository.
2. Import the repository into your Vercel dashboard.
3. In **Settings -> Environment Variables**, add the environment variables defined in `.env.example`.
4. Click **Deploy**.

> **Note**: For personal accounts on Vercel's Hobby plan, continuous automatic deployments from GitHub commits are completely free.

---

## 🔒 Security & Privacy

- **Row Level Security (RLS)**: PostgreSQL policies enforce strict user privacy so users can only view and modify their own playlists and profiles.
- **Token Bucket Rate Limiting**: High-volume search and Redis batch endpoints are protected using Upstash Redis sliding token buckets.
- **Referrer Protection**: Uses `referrerPolicy="no-referrer"` and server proxying to eliminate tracking and CORS restrictions.
- **Enterprise Security Headers**: Configured in `next.config.mjs` including `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and `Strict-Transport-Security`.

---

## 📄 License

This project is licensed under the [MIT License](LICENSE).

---

## 👨‍💻 Author

**Santheesh**  
GitHub: [@santheesh73](https://github.com/santheesh73)

⭐ If you enjoy using HeartTune, please consider starring the repository on GitHub!
