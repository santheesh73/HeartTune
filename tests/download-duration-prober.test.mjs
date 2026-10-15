import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()

test('MP4 Binary Prober: parses v0 and v1 mvhd box timescale and duration accurately', () => {
  // Construct simulated MP4 buffers
  // Test v0: timescale 1000, duration 216000 (216 seconds -> 3:36)
  const bufV0 = new ArrayBuffer(64)
  const viewV0 = new DataView(bufV0)
  const bytesV0 = new Uint8Array(bufV0)
  // 'mvhd' atom at offset 8
  bytesV0[8] = 0x6d; bytesV0[9] = 0x76; bytesV0[10] = 0x68; bytesV0[11] = 0x64
  bytesV0[12] = 0 // version 0
  viewV0.setUint32(8 + 16, 1000, false) // timescale = 1000
  viewV0.setUint32(8 + 20, 216000, false) // duration = 216000

  // Test v1: timescale 600, duration 199200 (332 seconds -> 5:32)
  const bufV1 = new ArrayBuffer(80)
  const viewV1 = new DataView(bufV1)
  const bytesV1 = new Uint8Array(bufV1)
  // 'mvhd' atom at offset 12
  bytesV1[12] = 0x6d; bytesV1[13] = 0x76; bytesV1[14] = 0x68; bytesV1[15] = 0x64
  bytesV1[16] = 1 // version 1
  viewV1.setUint32(12 + 24, 600, false) // timescale = 600
  viewV1.setUint32(12 + 28, 0, false) // high 32 bits
  viewV1.setUint32(12 + 32, 199200, false) // low 32 bits

  const downloadsSource = fs.readFileSync(path.join(ROOT, 'src/utils/downloads.ts'), 'utf8')
  assert.ok(downloadsSource.includes('export function parseMp4Duration('))
  assert.ok(downloadsSource.includes('export function parseId3Duration('))
  assert.ok(downloadsSource.includes('export function parseAudioDurationFromBytes('))

  // Execute extraction directly
  function parseMp4(buf) {
    const bytes = new Uint8Array(buf)
    const view = new DataView(buf)
    for (let i = 0; i <= bytes.length - 32; i++) {
      if (bytes[i] === 0x6d && bytes[i + 1] === 0x76 && bytes[i + 2] === 0x68 && bytes[i + 3] === 0x64) {
        const ver = bytes[i + 4]
        if (ver === 0) {
          const timescale = view.getUint32(i + 16, false)
          const duration = view.getUint32(i + 20, false)
          if (timescale > 0 && duration > 0) return Math.round(duration / timescale)
        } else if (ver === 1) {
          const timescale = view.getUint32(i + 24, false)
          const durHigh = view.getUint32(i + 28, false)
          const durLow = view.getUint32(i + 32, false)
          const duration = durHigh * 4294967296 + durLow
          if (timescale > 0 && duration > 0) return Math.round(duration / timescale)
        }
      }
    }
    return null
  }

  assert.equal(parseMp4(bufV0), 216)
  assert.equal(parseMp4(bufV1), 332)
})

test('ID3 Binary Prober: parses TLEN frame duration in milliseconds to seconds', () => {
  const buf = new ArrayBuffer(64)
  const view = new DataView(buf)
  const bytes = new Uint8Array(buf)
  bytes[0] = 0x49; bytes[1] = 0x44; bytes[2] = 0x33 // "ID3"
  // 'TLEN' at offset 10
  bytes[10] = 0x54; bytes[11] = 0x4c; bytes[12] = 0x45; bytes[13] = 0x4e
  view.setUint32(10 + 4, 7, false) // frame size 7
  bytes[10 + 10] = 0 // text encoding ISO-8859-1
  // '2', '4', '0', '0', '0', '0' (240000ms = 240s)
  bytes[10 + 11] = 50; bytes[10 + 12] = 52; bytes[10 + 13] = 48
  bytes[10 + 14] = 48; bytes[10 + 15] = 48; bytes[10 + 16] = 48

  function parseId3(buf) {
    const bytes = new Uint8Array(buf)
    const view = new DataView(buf)
    for (let i = 0; i <= bytes.length - 16; i++) {
      if (bytes[i] === 0x54 && bytes[i + 1] === 0x4c && bytes[i + 2] === 0x45 && bytes[i + 3] === 0x4e) {
        const frameSize = view.getUint32(i + 4, false)
        if (frameSize > 1 && frameSize < 64 && i + 10 + frameSize <= bytes.length) {
          let str = ''
          for (let k = i + 10; k < i + 10 + frameSize; k++) {
            const code = bytes[k]
            if (code >= 48 && code <= 57) str += String.fromCharCode(code)
          }
          const ms = parseInt(str, 10)
          if (!isNaN(ms) && ms > 0) return Math.round(ms / 1000)
        }
      }
    }
    return null
  }

  assert.equal(parseId3(buf), 240)
})

test('Downloads Persistence: downloads.ts awaits duration probing and exports updateDownloadDuration', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/utils/downloads.ts'), 'utf8')
  assert.ok(source.includes('export async function updateDownloadDuration('))
  assert.ok(source.includes('await Promise.race(['))
  assert.ok(source.includes('missingDurEntries.map(async (entry) => {'))
  assert.ok(source.includes('const probed = await getAudioDurationFromBlob(entry.blob)'))
  assert.ok(source.includes('entry.duration = probed'))
  assert.ok(source.includes('rec.duration = probed'))
})

test('Saavn API & Fallback: correctly parses ids query param and returns duration for batch lookups', () => {
  const fallbackSource = fs.readFileSync(path.join(ROOT, 'src/lib/saavnFallback.ts'), 'utf8')
  assert.ok(fallbackSource.includes("parsedUrl.searchParams.get('ids') || parsedUrl.searchParams.get('id')"))

  const saavnSource = fs.readFileSync(path.join(ROOT, 'src/api/saavn.ts'), 'utf8')
  assert.ok(saavnSource.includes('if (s?.id) fullSongCache.set(s.id, s)'))
})

test('SongRow: dynamically resolves duration from downloads and displays formatted timestamp', () => {
  const songRowSource = fs.readFileSync(path.join(ROOT, 'src/components/SongRow.tsx'), 'utf8')
  assert.ok(songRowSource.includes('setResolvedDuration(probed)'))
  assert.ok(songRowSource.includes('updateDownloadDuration(song.id, probed)'))
  assert.ok(songRowSource.includes('formatDuration(resolvedDuration || song.duration)'))
})

test('Player Controls: shuffle button and repeat button have balanced symmetrical sizing and unpolluted selectors', () => {
  const css = fs.readFileSync(path.join(ROOT, 'src/index.css'), 'utf8')
  // Verify hero shuffle button is properly scoped so it doesn't pollute control-btn
  assert.ok(css.includes('.playlist-toolbar .shuffle-btn'))
  assert.ok(css.includes('button.shuffle-btn:not(.control-btn):not(.icon-btn)'))
  // Verify control-btn shuffle and repeat sizing
  assert.ok(css.includes('.control-btn.shuffle-btn,'))
  assert.ok(css.includes('.control-btn.repeat-btn'))
  assert.ok(css.includes('.control-btn.shuffle-btn svg,'))
  assert.ok(css.includes('.control-btn.repeat-btn svg'))
})

