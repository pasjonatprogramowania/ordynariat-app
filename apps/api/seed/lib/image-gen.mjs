import { deflateSync } from 'node:zlib'

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const head = Buffer.from(type, 'ascii')
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head, data])), 0)
  return Buffer.concat([len, head, data, crc])
}

function parseHex(hex, fallback) {
  const clean = String(hex || '').replace('#', '')
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return fallback
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ]
}

/**
 * Tworzy poprawny obraz PNG (8-bit RGB, deflate) bez zależności zewnętrznych,
 * akceptowany przez PocketBase jako `image/png`.
 * @param {{ width?: number, height?: number, bgHex?: string, accentHex?: string, pattern?: 'banner' | 'photo' | 'avatar' }} [options]
 */
export function buildDemoPng(options = {}) {
  const width = options.width ?? 480
  const height = options.height ?? 320
  const pattern = options.pattern ?? 'photo'
  const [br, bg, bb] = parseHex(options.bgHex, [52, 71, 77])
  const [ar, ag, ab] = parseHex(options.accentHex, [210, 209, 203])

  const rowStride = 1 + width * 3
  const raw = Buffer.alloc(rowStride * height)

  for (let y = 0; y < height; y += 1) {
    const rowOff = y * rowStride
    raw[rowOff] = 0
    for (let x = 0; x < width; x += 1) {
      let mix = 0
      if (pattern === 'avatar') {
        const dx = x - width / 2
        const dy = y - height / 2
        const r = Math.hypot(dx, dy)
        const maxR = Math.min(width, height) * 0.36
        if (r < maxR && r > maxR * 0.45) mix = 0.85
        else if (r <= maxR * 0.45) mix = 0.45
      } else if (pattern === 'banner') {
        const wave = Math.sin(x / 36) * 18 + height * 0.58
        if (y > wave && y < wave + 24) mix = 0.75
        else if (y >= wave + 24) mix = 0.35
      } else {
        const inCard = x > width * 0.08 && x < width * 0.92 && y > height * 0.14 && y < height * 0.86
        const stripe = (x + y) % 48 < 10
        if (inCard && stripe) mix = 0.35
        else if (Math.abs(x - width / 2) < 12 || Math.abs(y - height / 2) < 12) mix = 0.85
      }
      const off = rowOff + 1 + x * 3
      raw[off] = Math.round(br + (ar - br) * mix)
      raw[off + 1] = Math.round(bg + (ag - bg) * mix)
      raw[off + 2] = Math.round(bb + (ab - bb) * mix)
    }
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  return Buffer.concat([
    PNG_SIG,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}
