/**
 * Dzielenie tekstu dokumentu na fragmenty do indeksu RAG (ADR-0064 pkt 4):
 * ~800 znaków z zakładką 100, cięcie na granicy akapitu albo zdania.
 */
export const CHUNK_SIZE = 800
export const CHUNK_OVERLAP = 100

const normalize = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

const boundary = (slice: string): number => {
  const candidates = ['\n\n', '. ', '? ', '! ', '.\n', '?\n', '!\n']
  let cut = -1
  for (const marker of candidates) cut = Math.max(cut, slice.lastIndexOf(marker))
  return cut
}

export function chunkText(text: string, size = CHUNK_SIZE, overlap = CHUNK_OVERLAP): string[] {
  const clean = normalize(text)
  if (!clean) return []
  const chunks: string[] = []
  let start = 0
  while (start < clean.length) {
    let end = Math.min(start + size, clean.length)
    if (end < clean.length) {
      const cut = boundary(clean.slice(start, end))
      // Za krótki fragment nie jest wart osobnego wpisu: tniemy po rozmiarze.
      if (cut > size / 2) end = start + cut + 1
    }
    chunks.push(clean.slice(start, end).trim())
    if (end >= clean.length) break
    start = Math.max(start + 1, end - overlap)
  }
  return chunks.filter((chunk) => chunk.length > 0)
}
