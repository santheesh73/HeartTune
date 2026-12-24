import { deflateSync, crc32 } from 'node:zlib'

/** A quiet tone as 8-bit mono WAV. Chromium's open-source build cannot decode AAC. */
export function wav(seconds) {
  const rate = 8000
  const size = rate * seconds
  const out = Buffer.alloc(44 + size)
  out.write('RIFF', 0)
  out.writeUInt32LE(36 + size, 4)
  out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(1, 22)
  out.writeUInt32LE(rate, 24)
  out.writeUInt32LE(rate, 28)
  out.writeUInt16LE(1, 32)
  out.writeUInt16LE(8, 34)
  out.write('data', 36)
  out.writeUInt32LE(size, 40)
  for (let i = 0; i < size; i += 1) out[44 + i] = 128 + Math.round(20 * Math.sin((i / rate) * 440 * 2 * Math.PI))
  return out
}

/** A square of one colour picked from the text, so different covers look different. */
export function png(text, side = 64) {
  const hue = crc32(text)
  const colour = [80 + (hue & 127), 60 + ((hue >> 8) & 127), 70 + ((hue >> 16) & 127)]
  const row = Buffer.concat([Buffer.from([0]), ...Array.from({ length: side }, () => Buffer.from(colour))])
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(side, 0)
  head.writeUInt32BE(side, 4)
  head.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: side }, () => row)))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
