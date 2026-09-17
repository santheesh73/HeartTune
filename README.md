# 🎵 HeartTune

> **Feel the Beat. Love the Music.**

HeartTune is a modern, high-performance, full-stack music streaming Progressive Web Application (PWA) inspired by leading music platforms like Spotify and Apple Music. Built with Next.js 16, React 19, TypeScript, and Supabase, it delivers a lightning-fast listening experience with instant playback, smart recommendation funnels, curated artist & genre mixes, and a rich dark-mode glassmorphic aesthetic.

---

## ✨ Key Features

### 🎧 Seamless Playback Engine
- **Synchronous Fast-Path Transition**: Zero-delay song transitions with pre-resolved audio URLs and seamless autoplay.
- **Lock-Screen & Media Session Controls**: Full lock-screen artwork, scrubbing, track skip, and persistent notification controls.
- **Smart Queue Management**: Intuitive queue panel with drag, reorder, auto-next, shuffle, and repeat modes.
- **Persistent Bottom Player**: Full-featured playback bar with responsive expand-to-fullscreen lyrics/artwork modal.

### 🎼 Curated & Personalized Playlists
- **Artist Essentials**: Dedicated curated collections for **Rockstar Anirudh**, **A.R. Rahman Classics**, **Sai Abhyankkar Hits**, **Hiphop Tamizha**, **G.V. Prakash Melodies**, and **Maestro Ilaiyaraaja**.
- **Genre & Mood Mixes**: Handcrafted playlists for **Mass Kuthu Songs**, **Soulful Melodies**, **Love Hits**, **Trending Now**, **Chill Vibes**, **Workout Mix**, and **Party Mix**.
- **Home "Your Playlists" Carousel**: Interactive horizontal slider right below Trending Songs for quick access.
- **Library Category Filters**: Filter your music collection instantly by *All*, *Artists*, *Genres & Moods*, or *Created by You*.
- **User Playlists**: Create, customize, edit, and organize personal public and private playlists with Supabase.

### 🔍 Advanced Search Experience
- **Multi-Field Lexical & Fuzzy Search**: BM25 relevance scoring and Damerau-Levenshtein typo tolerance.
- **Spotify-Style Entity Tabs**: Filter search results by *All*, *Songs*, *Artists*, *Albums*, and *Playlists*.
- **Confidence-Scored Top Result Hero**: Instant high-relevance card for exact artist or song matches.
- **Recent Search History**: Fast-access cached recent searches with direct play support.

### 🧠 Two-Stage Recommendation Engine & Deduplication
- **Multi-Source Candidate Generation**: Blends collaborative filtering, content similarity, playlist co-occurrence, and time-decayed trending signals.
- **Strict Cross-Section Deduplication**: Prevents repetitive tracks across Home feed carousels while keeping each curated playlist completely populated.
- **Strict Musician Attribution**: Isolates artist-dedicated mixes to ensure only genuine artist compositions appear.

### 🖼️ Resilient Artwork Pipeline
- **Multi-Tiered Fallback Resolution**: High-definition catalog images (`500x500`) automatically fall back to local Next.js server proxy (`/api/artwork`), global CDN mirror (`wsrv.nl`), and themed SVG vector fallbacks.
- **Zero Broken Image Placeholders**: Automatically prevents broken native browser image icons or premature placeholder drops.

### 📱 Progressive Web App (PWA) & Offline Readiness
- **Installable Experience**: Installable as a native-feeling app on iOS, Android, macOS, and Windows.
- **Offline Cache**: Preserves song metadata, album covers, and user playlists via IndexedDB and memory caches.

---

## 🛠 Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Framework** | [Next.js 16](https://nextjs.org/) (App Router, Turbopack) |
| **UI Library** | [React 19](https://react.dev/), [Framer Motion](https://www.framer.com/motion), [Lucide React](https://lucide.dev/) |
| **Language** | [TypeScript](https://www.typescriptlang.org/) (Strict Mode) |
| **Styling** | Vanilla CSS, Tailored HSL Design Tokens, Glassmorphism, Dark Mode |
| **Database & Auth** | [Supabase](https://supabase.com/) (PostgreSQL, Row Level Security, Auth) |
| **Caching & Rate Limiting** | [Upstash Redis](https://upstash.com/) (Token bucket rate limiting, TTL caching) |
| **Catalog API** | JioSaavn API Proxy with circuit-breaker fallback |
| **Monitoring** | [Sentry](https://sentry.io/) (Error telemetry & performance tracking) |
| **Deployment** | [Vercel](https://vercel.com/) |

---

## 📂 Project Structure

```text
HeartWave/
├── src/
│   ├── api/             # JioSaavn and external catalog API clients
│   ├── app/             # Next.js App Router endpoints & API proxy routes
│   │   ├── api/         # /api/artwork, /api/home, /api/search, /api/redis, etc.
│   │   └── layout.tsx   # Root layout and global providers
│   ├── components/      # Reusable UI components (ArtworkImage, Player, SectionSlider, etc.)
│   ├── context/         # React Context (PlayerContext, LibraryContext, LanguageContext, etc.)
│   ├── hooks/           # Custom hooks (useAuth, usePlaylists, useHomeSection, etc.)
│   ├── lib/             # Recommendation funnel, deduplication, security, and utilities
│   │   ├── recommendation/  # Collaborative filtering, candidate merger, ranking
│   │   └── utils/           # Artwork candidates, formatting, text helpers
│   ├── services/        # Recommendation service, playlist service, cache services
│   ├── types/           # Core TypeScript interfaces (Song, Album, Playlist, User)
│   └── views/           # Page views (Home, Library, Search, PlaylistDetail, Artist)
├── tests/               # Automated test suite (90 unit and integration tests)
├── public/              # Static assets, PWA manifest, service worker, icons
└── next.config.mjs      # Next.js configuration, security headers, image optimization
```

---

## ⚙️ Getting Started

### Prerequisites
- Node.js 18.18+ or 20+
- npm, pnpm, or yarn

### Installation

1. **Clone the repository**
   ```bash
   git clone https://github.com/santheesh73/HeartTune.git
   cd HeartTune/HeartWave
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
   Update `.env.local` with your credentials:
   ```env
   # Supabase Configuration
   NEXT_PUBLIC_SUPABASE_URL=https://your-project-id.supabase.co
   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=your-anon-publishable-key

   # Application URL
   NEXT_PUBLIC_SITE_URL=http://localhost:3000

   # Catalog & Proxy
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

4. **Run the local development server**
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## 🧪 Testing & Validation

The codebase includes an automated test suite covering deduplication, recommendation pipelines, search ranking, artwork resilience, audio playback, and rate limiting:

```bash
# Run unit and integration tests (90 tests)
npm run test

# Run TypeScript type verification
npm run typecheck

# Build production bundle with Turbopack
npm run build
```

---

## 🚀 Deployment

HeartTune is optimized for zero-config deployment on [Vercel](https://vercel.com/):

1. Import your GitHub repository into Vercel.
2. Under **Project Settings -> Environment Variables**, add the environment variables from `.env.example`.
3. Set Root Directory to `HeartWave` (if deploying from a monorepo or nested directory).
4. Click **Deploy**.

> **Tip**: If deploying on a personal Hobby account, automatic deployments from git pushes are completely free with zero team contributor restrictions.

---

## 🔒 Security & Privacy

- **Row Level Security (RLS)**: Enforces privacy so users can only modify their own playlists and profile settings.
- **Server-Side Token Bucket Rate Limiting**: Protects high-risk search and Redis batch routes using Upstash Redis.
- **Image Proxy & Referrer Protection**: Uses `referrerPolicy="no-referrer"` and server proxying to eliminate CDN tracking and CORS issues.
- **Enterprise Security Headers**: Configured in `next.config.mjs` including `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and `Strict-Transport-Security`.

---

## 📄 License

This project is licensed under the [MIT License](LICENSE).

---

## 👨‍💻 Author

**Santheesh**  
GitHub: [@santheesh73](https://github.com/santheesh73)

If you enjoy HeartTune, consider leaving a ⭐ on the repository!
