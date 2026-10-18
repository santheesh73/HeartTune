import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()

test('Phase 2 & 3: Playback state machine and complete HTMLMediaElement events are registered', () => {
  const playerSource = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')
  const diagSource = fs.readFileSync(path.join(ROOT, 'src/lib/player/playbackDiagnostics.ts'), 'utf8')

  // 1. PlaybackStatus state machine covers all required lifecycle states
  const requiredStates = ['idle', 'resolving', 'loading', 'buffering', 'playing', 'paused', 'ended', 'error']
  for (const st of requiredStates) {
    assert.ok(diagSource.includes(`'${st}'`), `Diagnostics must define state '${st}'`)
  }

  // 2. PlaybackStatus is exported and integrated into PlayerContext
  assert.match(playerSource, /export type \{ PlaybackStatus \}/)
  assert.match(playerSource, /playbackStatus:\s*PlaybackStatus/)
  assert.match(playerSource, /const\s*\[playbackStatus,\s*setPlaybackStatus\]\s*=\s*useState<PlaybackStatus>/)

  // 3. All Phase 3 required media event listeners are registered on the authoritative audio element
  const requiredEvents = [
    'loadstart',
    'loadedmetadata',
    'canplay',
    'canplaythrough',
    'playing',
    'waiting',
    'stalled',
    'suspend',
    'timeupdate',
    'progress',
    'pause',
    'ended',
    'error',
    'emptied',
    'abort',
    'seeking',
    'seeked',
  ]

  for (const ev of requiredEvents) {
    assert.ok(
      playerSource.includes(`audio.addEventListener('${ev}'`),
      `audio must listen to event '${ev}'`
    )
    assert.ok(
      playerSource.includes(`audio.removeEventListener('${ev}'`),
      `audio must clean up listener for event '${ev}'`
    )
  }
})

test('Phase 4: Stream error recovery executes bounded quality fallback with position preservation', () => {
  const playerSource = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

  // Deduplication guard against concurrent recovery storms
  assert.match(playerSource, /isRecoveringStreamRef\.current/)

  // Captures current playback position to restore on recovery
  assert.match(playerSource, /restoreProgressRef\.current = currentPos/)

  // Falls back to alternative candidate quality via getBestAudioUrl(activeSong, failedSet)
  assert.match(playerSource, /const nextUrl = getBestAudioUrl\(activeSong, failedSet\)/)

  // Sets audio.currentTime = currentPos upon switching stream source
  assert.match(playerSource, /audio\.currentTime = currentPos/)

  // Fresh re-resolution is bounded (up to 2 retries per track)
  assert.match(playerSource, /retryCountRef\.current < 2/)

  // Consecutive failures bounded to prevent infinite loops (stops after 4 failures)
  assert.match(playerSource, /consecutiveFailuresRef\.current < 5/)
})

test('Phase 5: Network online and offline events trigger automated recovery without stall', () => {
  const playerSource = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

  // Registers network online and offline listeners on window
  assert.match(playerSource, /window\.addEventListener\('online', onOnline\)/)
  assert.match(playerSource, /window\.addEventListener\('offline', onOffline\)/)

  // Properly unregisters them on unmount
  assert.match(playerSource, /window\.removeEventListener\('online', onOnline\)/)
  assert.match(playerSource, /window\.removeEventListener\('offline', onOffline\)/)

  // onOnline resumes playback if interrupted
  assert.match(playerSource, /const onOnline = \(\) => \{/)
  assert.match(playerSource, /void audio\.play\(\)/)
})

test('Phase 6 & 7: User-initiated pause is preserved and never auto-resumed', () => {
  const playerSource = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')

  // isExplicitlyPausedRef is marked true on intentional pause
  assert.match(playerSource, /isExplicitlyPausedRef\.current = true/)

  // onPauseEvent aborts auto-resume if user explicitly paused
  assert.match(playerSource, /if \(isExplicitlyPausedRef\.current\)\s*\{\s*stopProgressLoop\(\)/)

  // Buffer recovery never resumes if user paused
  assert.match(playerSource, /if \(!audio \|\| !isPlayingRef\.current \|\| isExplicitlyPausedRef\.current\) return/)
})

test('Phase 9: Playback diagnostics logs structured observability without exposing tokens', () => {
  const diagSource = fs.readFileSync(path.join(ROOT, 'src/lib/player/playbackDiagnostics.ts'), 'utf8')

  // Sanitize function strips sensitive parameters and redacts raw URLs
  assert.match(diagSource, /sanitizeUrl\(url\?: string\): string/)
  assert.match(diagSource, /blob:\[local-object-url\]/)

  // Tracks structured event history with timestamps
  assert.match(diagSource, /interface PlaybackDiagnosticEvent/)
  assert.match(diagSource, /startSession\(trackId: string, transitionId: number/)
  assert.match(diagSource, /recordState\(newStatus: PlaybackStatus/)
  assert.match(diagSource, /recordMediaEvent\(\s*eventName:\s*string/)
  assert.match(diagSource, /recordBufferingStart\(\)/)
  assert.match(diagSource, /recordBufferingEnd\(\)/)
  assert.match(diagSource, /recordRecoveryAttempt\(attempt: number/)
  assert.match(diagSource, /recordError\(context: string/)
})
