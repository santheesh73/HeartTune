# 🎵 HeartTune

> **Next-Generation Music Streaming Progressive Web Application**  
> *Designed and Engineered by Santheesh.*

[![Next.js](https://img.shields.io/badge/Next.js-16.3-black?style=flat-square&logo=next.js)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19.2-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.0+-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL-3ECF8E?style=flat-square&logo=supabase&logoColor=white)](https://supabase.com/)
[![Upstash Redis](https://img.shields.io/badge/Upstash-Redis-00E599?style=flat-square&logo=redis&logoColor=white)](https://upstash.com/)
[![Tests](https://img.shields.io/badge/Tests-316%20Passing-brightgreen?style=flat-square)](tests/)
[![License](https://img.shields.io/badge/License-Proprietary-red.svg?style=flat-square)](#-intellectual-property--proprietary-notice)

---

## 🌟 Executive Overview

**HeartTune** is an enterprise grade, high-fidelity music streaming Progressive Web Application (PWA) inspired by industry standards set by Spotify and Apple Music. Built from the ground up with **Next.js 16 (Turbopack)**, **React 19**, **TypeScript**, and **Supabase**, HeartTune combines state-of-the-art audio streaming architectures with a machine-learning-inspired two-stage recommendation funnel, resilient media pipelines, and a refined glassmorphic interface tailored for desktop and mobile environments.

---

## 🚀 Key Architectural Innovations

### 1. 🎧 Zero-Latency Playback Engine

- **Synchronous Fast-Path Transition**: Resolves upcoming audio stream URLs ahead of time (`getFastTrackUrl`), allowing instant, zero-delay track switching without audio-context dropouts or stream initialization lag.
- **Proactive Next-Track Preloading**: Background pipeline pre-caches and validates audio sources for up to 3 upcoming tracks in the playback queue.
- **Lock-Screen & MediaSession Integration**: Comprehensive system-level controls with dynamic high-resolution artwork, progress synchronization, track skipping, and background audio persistence.
- **Resilient Error Isolation**: Routes and audio elements are encapsulated within a dedicated `ErrorBoundary` hierarchy to ensure view rendering errors never disrupt ongoing music playback.

### 2. 🔍 Contextual Search & Smart Queue Architecture

- **Multi-Field Lexical & Fuzzy Ranking**: Real-time BM25 relevance scoring coupled with Damerau-Levenshtein typo tolerance for misspelled artist names, movie titles, and tracks.
- **Entity Tabs & Confidence Scoring**: Instant filtering across *All*, *Songs*, *Artists*, *Albums*, and *Playlists* with confidence-scored hero matches.
- **Movie & Artist Queue Resolution**: When a searched song is selected:
  - The chosen song begins playing immediately with zero latency.
  - The upcoming queue dynamically loads the rest of the **same movie/soundtrack album** followed by top hits from the **same primary artist**.
  - **Keyword Deduplication Engine**: Automatically identifies and filters out duplicate titles, remixes, covers, and lofi versions sharing the searched keyword.

### 3. 🧠 Two-Stage Recommendation Engine & Deduplication

- **Multi-Source Candidate Generation**: Concurrently gathers candidate recommendations across 5 specialized vectors:
  1. *Taste Matching* (learned from the listener's own plays, skips and likes)
  2. *Content Similarity* (acoustic profile & taste alignment)
  3. *Playlist Co-occurrence* (graph association networks)
  4. *Time-Decayed Trending* (recency-weighted popularity)
  5. *Sequential Next-Track* (Markov transition probability chains)
- **Strict Cross-Section Deduplication**: Enforces canonical track grouping across all Home feed carousels, guaranteeing that every section is fully populated without repetitive tracks.

### 4. 🌐 Adaptive Multi-Language Matrix

- **Seamless Language Switching**: Instant real-time re-ranking across **8 supported languages**: *Tamil (தமிழ்)*, *Hindi (हिंदी)*, *Telugu (తెలుగు)*, *Malayalam (മലയാളം)*, *Kannada (ಕನ್ನಡ)*, *Punjabi (ਪੰਜਾਬੀ)*, *English*, and *All Languages*.
- **Responsive Dual-Mode Shell**:
  - **Desktop**: Pinned navigation sidebar, synchronized player bar, and inline language selector.
  - **Mobile**: Sticky glassmorphic topbar with a shared 32px vertical centerline for the language changer and user profile, leaving content clean and uncrowded.
- **Distributed Cache Invalidation**: Language transitions trigger automatic Redis cache invalidation, ensuring immediate fresh content delivery.

### 5. 🖼️ Resilient Multi-Tier Artwork Pipeline

- **Zero-Broken-Image Architecture**: High-definition catalog images (`500x500`) automatically cascade through a multi-tiered fallback strategy:
  1. Primary CDN catalog source
  2. Local server-side image proxy (`/api/artwork`)
  3. Global mirror CDN (`wsrv.nl`)
  4. Themed SVG vector fallbacks
- **CacheStorage Persistence**: Service worker integration caches validated artwork for instant offline rendering.

### 6. 🎤 High-Precision Synced Lyrics & Transliteration Subsystem

- **Zero-CORS Server-Side Proxy**: Routes upstream lyrics requests through an authenticated `/api/lyrics` proxy with exponential retry backoff, completely eliminating browser CORS blocks and 429 rate limit errors.
- **Soundtrack & Multi-Artist Resolvers**: Normalizes movie soundtrack tags, subtitles, and multi-artist credits for reliable catalog matching.
- **Dynamic Multi-Script Support**: Seamless live switching between original, Tamil (தமிழ்), and Tanglish transliterated lyrics.
- **Hardware-Accelerated Smooth Motion**: GPU-optimized gliding scroll tracker with zero layout reflow and interactive time-seeking.

---

## 🛠 Tech Stack

| Domain | Technology | Purpose |
| :--- | :--- | :--- |
| **Framework** | [Next.js 16](https://nextjs.org/) | App Router, Turbopack, Serverless API Routes |
| **Frontend** | [React 19](https://react.dev/), [TypeScript](https://www.typescriptlang.org/) | Concurrent rendering, strict type safety |
| **UI & Styling** | Vanilla CSS, [Framer Motion](https://www.framer.com/motion), [Lucide Icons](https://lucide.dev/) | High-performance animations, tailored design tokens |
| **Database & Auth** | [Supabase](https://supabase.com/) (PostgreSQL) | User authentication, Row Level Security, playlist persistence |
| **Cache & Rate Limiting** | [Upstash Redis](https://upstash.com/) | Token-bucket rate limiting, low-latency catalog caching |
| **Media & Audio** | HTML5 Audio, Web MediaSession API | Background playback, lock-screen controls, gapless audio |
| **Monitoring** | [Sentry Enterprise](https://sentry.io/) | Performance monitoring, real-time error telemetry |

---

## 📂 System Architecture & Directory Structure

```text
HeartWave/
├── public/                     # Static PWA manifests, icons, service worker
├── src/
│   ├── api/                    # Catalog clients, fallback handlers, response normalizers
│   ├── app/                    # Next.js App Router endpoints & secure server API routes
│   │   ├── api/                # /api/artwork, /api/home, /api/search, /api/redis/batch
│   │   └── layout.tsx          # Root shell and persistent application providers
│   ├── components/             # Reusable UI components & atomic design elements
│   │   ├── ArtworkImage.tsx    # Multi-tiered resilient image resolution component
│   │   ├── ErrorBoundary.tsx   # React error boundary with non-disruptive retry
│   │   ├── PlayerBar.tsx       # Persistent player controls & MediaSession driver
│   │   ├── SongRow.tsx         # Track item row with gestures & contextual playback
│   │   ├── TopResultCard.tsx   # High-confidence hero search card
│   │   └── ...
│   ├── context/                # Global state (PlayerContext, LibraryContext, LanguageContext)
│   ├── hooks/                  # Custom hooks (useAuth, usePlaylists, useIsMobile)
│   ├── lib/                    # Proprietary recommendation, ranking, and search engines
│   │   ├── recommendation/     # 5-source candidate generator, ranking, deduplication
│   │   ├── search/             # BM25 lexical search, semantic search, search merger
│   │   └── utils/              # Search queue building, artwork candidates, formatters
│   ├── services/               # Recently played, search history, cache services
│   ├── types/                  # Strict TypeScript interfaces and database types
│   └── views/                  # Primary views (Home, Search, Library, Album, Artist)
├── tests/                      # Automated test suite (316 unit & integration tests)
├── next.config.mjs             # Security headers, CSP, Turbopack, and build config
└── package.json                # Project dependencies and operational scripts
```

---

## 🧪 Verification & Quality Assurance

HeartTune maintains an automated test suite comprising **316 unit and integration tests** across 36 test files:

- ✅ **Playback & Fast-Path Transitions**: Audio element reuse, synchronous stream resolution, MediaSession lock-screen actions.
- ✅ **Search Deduplication**: Verification of keyword filtering, movie soundtrack clustering, and artist queue prioritization.
- ✅ **Home Feed & Deduplication**: Canonical track grouping, cross-section deduplication, full section target-size backfill guarantee.
- ✅ **Two-Stage Recommendation Engine**: 5 concurrent candidate generation streams, ranking weights, diversity penalty, cold-start adaptation.
- ✅ **Synchronized Lyrics Subsystem**: LRC parsing, Perlin smooth scrolling, soundtrack title matching, and regional transliteration.
- ✅ **Security & Middleware**: Upstash Redis token-bucket rate limiting, protected route enforcement, Supabase RLS policies.
- ✅ **Queue & Offline Hardening**: Swipe-to-queue gestures, bounded prefetch queue, resilient multi-tiered artwork caching.

To validate and verify readiness for deployment:

```bash
# Complete one-step deployment pre-flight verification
npm run deploy:check

# Run unit and integration tests (316 tests)
npm test

# Validate TypeScript type consistency across all modules
npm run typecheck

# Run ESLint validation
npm run lint

# Audit dependencies for security vulnerabilities
npm run security:audit
```

---

## 🚀 Deployment Guide

HeartTune is fully configured for deployment on modern cloud platforms (Vercel, Docker, Render, Railway, or VPS).

### Option 1: Vercel Deployment (Recommended)

1. **Import Repository**: Connect your GitHub repository (`HeartTune`) in the [Vercel Dashboard](https://vercel.com/new).
2. **Framework Preset**: Next.js (automatically detected via `vercel.json`).
3. **Environment Variables**: Add your production variables in the Vercel Project Settings:
   - `NEXT_PUBLIC_SITE_URL`: Your production URL (e.g., `https://your-domain.vercel.app`)
   - `NEXT_PUBLIC_SUPABASE_URL`: Your Supabase project URL
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: Your Supabase anon/publishable key
   - `NEXT_PUBLIC_SAAVN_API_URL`: Catalog API that the browser tries first (e.g., `https://saavn.sumit.co`). `/api` requests are never proxied to it
   - `UPSTASH_REDIS_REST_URL`: Upstash Redis REST URL (for rate limiting and caching)
   - `UPSTASH_REDIS_REST_TOKEN`: Upstash Redis REST Token
   - *(Optional)* `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_DSN`, `SENTRY_AUTH_TOKEN` (for error tracking)
   - *(Optional)* `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `YOUTUBE_API_KEY` (for playlist import)
4. **Deploy**: Trigger deployment via Git push or the Vercel dashboard.

### Option 2: Docker / Container Deployment

HeartTune includes an optimized multi-stage `Dockerfile`:

```bash
# 1. Build the Docker image
docker build -t hearttune:latest .

# 2. Run the container with your environment file
docker run -p 3000:3000 --env-file .env.local hearttune:latest
```

### Option 3: Node.js / Self-Hosted Production Server

```bash
# 1. Install dependencies
npm ci

# 2. Build production assets
npm run build

# 3. Start the production server (natively respects $PORT)
npm start
```

---

## 🔒 Intellectual Property & Proprietary Notice

**Copyright © 2026 Santheesh. All Rights Reserved.**

This repository and its contents are the private intellectual property of **Santheesh**. The code, designs, recommendation heuristics, search algorithms, and architectural patterns contained herein are published for **portfolio demonstration, code review, and technical evaluation purposes only**.

- **No Unauthorized Replication**: Cloning, forking, reproducing, hosting public mirrors, or distributing derivative works of this project for public or commercial purposes is strictly prohibited without explicit written consent.
- **Private Infrastructure**: Full functionality relies on private Supabase PostgreSQL database schemas (with custom triggers and Row Level Security policies), dedicated Upstash Redis clusters, and proprietary catalog API bridges maintained on private infrastructure.

For technical inquiries, collaboration proposals, or professional opportunities:

- **Author**: Santheesh
- **GitHub**: [@santheesh73](https://github.com/santheesh73)

---

<div align="center">

<a href="https://github.com/santheesh73">
  <img src="https://img.shields.io/badge/Author-Santheesh%20S-181717?style=for-the-badge&logo=github&logoColor=white" alt="Author" />
</a>
<a href="https://github.com/santheesh73?tab=repositories">
  <img src="https://img.shields.io/badge/Portfolio-Projects-DC2626?style=for-the-badge&logo=git&logoColor=white" alt="Projects" />
</a>

<br>

<sub>Developed for the Educational purpose</sub><br>
<sub>Crafted with care by <a href="https://github.com/santheesh73"><b>Santheesh S</b></a></sub>

</div>

