import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  determineAudioExtension,
  generateLocalDownloadFilename,
} from '../src/services/downloadManager.ts'

const ROOT = process.cwd()

test('Download Manager: determines audio extensions accurately based on MIME types and URLs', () => {
  assert.equal(determineAudioExtension('audio/mp4'), 'm4a')
  assert.equal(determineAudioExtension('audio/x-m4a'), 'm4a')
  assert.equal(determineAudioExtension('', 'https://cdn.example.com/song.m4a?token=123'), 'm4a')
  assert.equal(determineAudioExtension('audio/mpeg'), 'mp3')
  assert.equal(determineAudioExtension('', 'https://cdn.example.com/song.mp3'), 'mp3')
  assert.equal(determineAudioExtension('audio/ogg'), 'ogg')
  assert.equal(determineAudioExtension('audio/aac'), 'aac')
  assert.equal(determineAudioExtension('audio/flac'), 'flac')
})

test('Download Manager: sanitizes filesystem forbidden characters in local download filenames', () => {
  const song = {
    id: 'song1',
    name: 'Love / War: Part * 1 ? "Official" <Remix> | Final',
    duration: 210,
    artists: {
      primary: [{ id: 'art1', name: 'AC/DC & Guns N\' Roses' }],
    },
    album: { id: 'alb1', name: 'Rock Hits' },
    image: [],
    downloadUrl: [],
  }

  const filename = generateLocalDownloadFilename(song, 'm4a')
  // Must not contain forbidden characters: / \ : * ? " < > |
  assert.ok(!/[/\\:*?"<>|]/.test(filename), `Filename contains forbidden chars: ${filename}`)
  assert.ok(filename.endsWith('.m4a'))
  assert.ok(filename.includes('AC_DC'))
  assert.ok(filename.includes('Love _ War_ Part _ 1 _ _Official_ _Remix_ _ Final'))
})

test('Download Destination Modal: exists and implements clean two-option chooser UI', () => {
  const modalPath = path.join(ROOT, 'src/components/DownloadDestinationModal.tsx')
  assert.ok(fs.existsSync(modalPath), 'DownloadDestinationModal.tsx must exist')
  const content = fs.readFileSync(modalPath, 'utf8')

  // Requirement 2 & 3: Clear user-facing language
  assert.ok(content.includes('Download this song'))
  assert.ok(content.includes("Choose where you'd like to save it") || content.includes('Choose where you&apos;d like to save it'))
  assert.ok(content.includes('Download inside app'))
  assert.ok(content.includes('Save for offline listening in Hearttune'))
  assert.ok(content.includes('Download locally'))
  assert.ok(content.includes('Save the audio file to your device'))

  // State indicators and cancellation
  assert.ok(content.includes('Available offline'))
  assert.ok(content.includes('Saved on device'))
  assert.ok(content.includes('cancelDownload'))
  assert.ok(content.includes('Cancel Download'))
  assert.ok(content.includes('Cancel'))
})

test('LibraryContext: implements dual-destination methods and state separation', () => {
  const contextPath = path.join(ROOT, 'src/context/LibraryContext.tsx')
  const content = fs.readFileSync(contextPath, 'utf8')

  // Independent destinations and states
  assert.ok(content.includes('downloadInsideApp'))
  assert.ok(content.includes('downloadToDevice'))
  assert.ok(content.includes('isDownloadedInsideApp'))
  assert.ok(content.includes('isDownloadedLocally'))
  assert.ok(content.includes('downloadingAppIds'))
  assert.ok(content.includes('downloadingLocalIds'))
  assert.ok(content.includes('localDownloadedIds'))
  assert.ok(content.includes('openDownloadChooser'))
  assert.ok(content.includes('closeDownloadChooser'))
  assert.ok(content.includes('cancelDownload'))

  // Section 31: Reusing existing offline in-app audio blob when available
  assert.ok(content.includes('Reusing existing offline in-app audio blob for local download'))
})

test('SongRow: tapping download button triggers destination chooser instead of immediate blind download', () => {
  const songRowPath = path.join(ROOT, 'src/components/SongRow.tsx')
  const content = fs.readFileSync(songRowPath, 'utf8')

  assert.ok(content.includes('openDownloadChooser'))
  assert.ok(content.includes('isDownloadedInsideApp'))
  assert.ok(content.includes('isDownloadedLocally'))
  assert.ok(content.includes('openDownloadChooser(song)'))
})

test('Downloads View: distinguishes between songs available offline in app vs saved on device', () => {
  const downloadsPath = path.join(ROOT, 'src/views/Downloads.tsx')
  const content = fs.readFileSync(downloadsPath, 'utf8')

  assert.ok(content.includes('Offline in Hearttune'))
  assert.ok(content.includes('Saved to Device'))
  assert.ok(content.includes('setDestinationTab'))
  assert.ok(content.includes('filteredLocalRecords'))
})

test('PlayerBar: fullscreen player renders download button near the Like button', () => {
  const playerBarPath = path.join(ROOT, 'src/components/PlayerBar.tsx')
  const content = fs.readFileSync(playerBarPath, 'utf8')

  assert.ok(content.includes('fullscreen-download-btn'), 'fullscreen-download-btn exists')
  assert.ok(content.includes('fullscreen-heart-btn'), 'fullscreen-heart-btn exists')
  assert.ok(content.includes('openDownloadChooser(currentSong)'), 'triggers download destination chooser for currentSong')
  assert.ok(content.includes('player-fullscreen-actions'), 'actions container groups download and heart buttons')
})

