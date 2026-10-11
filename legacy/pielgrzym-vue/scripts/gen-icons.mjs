// Generuje ikony PWA (krzyż na tle #35444C) czystym stdlib node. Uruchom raz:
// node scripts/gen-icons.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const crcTable = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c
  }
  return t
})()
const crc32 = (b) => {
  let c = 0xffffffff
  for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const c = Buffer.alloc(12 + data.length)
  c.writeUInt32BE(data.length, 0)
  c.write(type, 4)
  data.copy(c, 8)
  c.writeUInt32BE(crc32(c.subarray(4, 8 + data.length)), 8 + data.length)
  return c
}

function icon(size) {
  const bg = [53, 68, 76, 255]
  const fg = [255, 255, 255, 255]
  const px = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const inV = x >= size * 0.44 && x < size * 0.56 && y >= size * 0.2 && y < size * 0.8
      const inH = y >= size * 0.38 && y < size * 0.5 && x >= size * 0.28 && x < size * 0.72
      const c = inV || inH ? fg : bg
      c.forEach((v, i) => { px[(y * size + x) * 4 + i] = v })
    }
  }
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0
    px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

mkdirSync(new URL('../public/icons', import.meta.url), { recursive: true })
for (const s of [192, 512]) {
  const p = new URL(`../public/icons/icon-${s}.png`, import.meta.url)
  writeFileSync(p, icon(s))
  console.log('wrote', p.pathname)
}
