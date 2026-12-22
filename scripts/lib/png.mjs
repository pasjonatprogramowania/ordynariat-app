/**
 * Mały koder i dekoder PNG na `zlib` z Node (8 bitów, bez przeplotu).
 *
 * Wspólny dla generatora ikon (`apps/web/scripts/gen-icons.mjs`) i ich kontroli
 * (`scripts/check-icons.mjs`), żeby nie dodawać do repo biblioteki graficznej.
 */
import { crc32, deflateSync, inflateSync } from 'node:zlib'

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
/** Liczba kanałów dla typu koloru PNG: RGB i RGBA. */
const CHANNELS = { 2: 3, 6: 4 }

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

/**
 * Koduje piksele RGBA. Kanał alfa trafia do pliku tylko wtedy, gdy obraz ma
 * przezroczystość.
 */
export function encodePng(width, height, rgba) {
  let opaque = true
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) opaque = false
  const colorType = opaque ? 2 : 6
  const bpp = CHANNELS[colorType]
  const stride = width * bpp
  // Każdy wiersz zaczyna bajt filtra; zero (bez filtra) daje najmniejsze pliki przy płaskich kolorach.
  const raw = Buffer.alloc((stride + 1) * height)
  for (let i = 0; i < width * height; i++) {
    const at = Math.floor(i / width) + 1 + i * bpp
    for (let c = 0; c < bpp; c++) raw[at + c] = rgba[i * 4 + c]
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = colorType
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** Dekoduje PNG zapisany przez `encodePng` do pikseli RGBA. */
export function decodePng(file) {
  if (!file.subarray(0, 8).equals(SIGNATURE)) throw new Error('to nie jest plik PNG')
  const width = file.readUInt32BE(16)
  const height = file.readUInt32BE(20)
  const colorType = file[25]
  const bpp = CHANNELS[colorType]
  if (file[24] !== 8 || !bpp || file[28] !== 0) throw new Error('nieobsługiwany format PNG')

  const idat = []
  for (let at = 8; at < file.length;) {
    const length = file.readUInt32BE(at)
    if (file.toString('ascii', at + 4, at + 8) === 'IDAT') idat.push(file.subarray(at + 8, at + 8 + length))
    at += length + 12
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * bpp
  const rgba = new Uint8Array(width * height * 4).fill(255)
  for (let y = 0; y < height; y++) {
    if (raw[y * (stride + 1)] !== 0) throw new Error('nieobsługiwany filtr PNG')
  }
  for (let i = 0; i < width * height; i++) {
    const at = Math.floor(i / width) + 1 + i * bpp
    for (let c = 0; c < bpp; c++) rgba[i * 4 + c] = raw[at + c]
  }
  return { width, height, rgba }
}
