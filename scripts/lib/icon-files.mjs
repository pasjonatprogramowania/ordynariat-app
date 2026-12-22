/** Kontenery ikon Windows (`.ico`) i macOS (`.icns`) na gotowych obrazach PNG. */

/** Składa `.ico` z listy `[bok, png]`; bok 256 zapisuje się jako 0. */
export function encodeIco(images) {
  const header = Buffer.alloc(6 + 16 * images.length)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = header.length
  images.forEach(([size, png], index) => {
    const at = 6 + 16 * index
    header[at] = header[at + 1] = size % 256
    header.writeUInt16LE(1, at + 4)
    header.writeUInt16LE(32, at + 6)
    header.writeUInt32LE(png.length, at + 8)
    header.writeUInt32LE(offset, at + 12)
    offset += png.length
  })
  return Buffer.concat([header, ...images.map(([, png]) => png)])
}

/** Typy wpisów `.icns` z danymi PNG dla boku w pikselach (zwykłe i Retina). */
const ICNS_TYPES = {
  32: ['ic11'],
  64: ['ic12'],
  128: ['ic07'],
  256: ['ic08', 'ic13'],
  512: ['ic09', 'ic14'],
  1024: ['ic10'],
}

/** Składa `.icns` z listy `[bok, png]`. */
export function encodeIcns(images) {
  const entry = (type, data) => {
    const header = Buffer.alloc(8)
    header.write(type, 'ascii')
    header.writeUInt32BE(data.length + 8, 4)
    return Buffer.concat([header, data])
  }
  const entries = images.flatMap(([size, png]) => ICNS_TYPES[size].map((type) => entry(type, png)))
  return entry('icns', Buffer.concat(entries))
}
