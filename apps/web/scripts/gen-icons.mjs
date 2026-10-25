#!/usr/bin/env node
/**
 * Generator ikon PWA z jednego źródła (P-06).
 *
 * Rysuje krzyż na tle marki `#35444C` i zapisuje wszystkie rozmiary wymagane
 * przez manifest. Zero zależności: własny rasteryzer + koder PNG (zlib w Node),
 * żeby nie dodawać do repo biblioteki graficznej używanej raz na jakiś czas.
 *
 * Użycie: node apps/web/scripts/gen-icons.mjs
 */
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = join(ROOT, 'public', 'icons')

const SIZE = 1024
const BACKGROUND = [0x35, 0x44, 0x4c, 0xff]
const FOREGROUND = [0xe6, 0xe6, 0xe6, 0xff]

/** Rysuje krzyż na przezroczystym tle; `scale` < 1 daje margines maskowalny. */
function drawCross(size, scale) {
  const pixels = new Uint8Array(size * size * 4)
  const arm = Math.round(size * 0.14 * scale)
  const vertical = Math.round(size * 0.66 * scale)
  const horizontal = Math.round(size * 0.5 * scale)
  const cx = size / 2
  const cy = size / 2 - size * 0.04 * scale

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const inVertical = Math.abs(x - cx) <= arm / 2 && Math.abs(y - cy) <= vertical / 2
      const inHorizontal = Math.abs(y - cy) <= arm / 2 && Math.abs(x - cx) <= horizontal / 2
      if (inVertical || inHorizontal) {
        pixels.set(FOREGROUND, (y * size + x) * 4)
      }
    }
  }
  return pixels
}

/** Składa tło i pierwszy plan w jeden obraz RGBA. */
function compose(size, scale) {
  const out = new Uint8Array(size * size * 4)
  const cross = drawCross(size, scale)
  for (let i = 0; i < out.length; i += 4) {
    const alpha = cross[i + 3] / 255
    out[i] = Math.round(BACKGROUND[0] * (1 - alpha) + cross[i] * alpha)
    out[i + 1] = Math.round(BACKGROUND[1] * (1 - alpha) + cross[i + 1] * alpha)
    out[i + 2] = Math.round(BACKGROUND[2] * (1 - alpha) + cross[i + 2] * alpha)
    out[i + 3] = 0xff
  }
  return out
}

/** Skalowanie metodą uśredniania bloków (box filter) - brak zależności. */
function downscale(source, sourceSize, targetSize) {
  if (sourceSize === targetSize) return source
  const out = new Uint8Array(targetSize * targetSize * 4)
  const ratio = sourceSize / targetSize
  for (let ty = 0; ty < targetSize; ty++) {
    for (let tx = 0; tx < targetSize; tx++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      let n = 0
      const y0 = Math.floor(ty * ratio)
      const y1 = Math.floor((ty + 1) * ratio)
      const x0 = Math.floor(tx * ratio)
      const x1 = Math.floor((tx + 1) * ratio)
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const i = (sy * sourceSize + sx) * 4
          r += source[i]
          g += source[i + 1]
          b += source[i + 2]
          a += source[i + 3]
          n++
        }
      }
      const o = (ty * targetSize + tx) * 4
      out[o] = Math.round(r / n)
      out[o + 1] = Math.round(g / n)
      out[o + 2] = Math.round(b / n)
      out[o + 3] = Math.round(a / n)
    }
  }
  return out
}

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

/** Minimalny koder PNG (RGBA, 8 bitów, filtr 0). */
function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0
    rgba.subarray(y * width * 4, (y + 1) * width * 4).forEach((value, index) => {
      raw[y * (width * 4 + 1) + 1 + index] = value
    })
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function writeIcon(name, size, scale) {
  const source = compose(SIZE, scale)
  writeFileSync(join(OUT_DIR, name), encodePng(size, size, downscale(source, SIZE, size)))
  console.log(`${name}: ${size}x${size}`)
}

mkdirSync(OUT_DIR, { recursive: true })
writeIcon('icon-96.png', 96, 1)
writeIcon('icon-180.png', 180, 1)
writeIcon('icon-192.png', 192, 1)
writeIcon('icon-512.png', 512, 1)
writeIcon('icon-maskable-512.png', 512, 0.6)
