/**
 * Wyszukiwanie po stronie klienta: ranking tytuł > treść, fragment wersu
 * i podświetlenie frazy (issue #361). Czysta logika, bez Vue i DOM.
 *
 * Serwer nadal zawęża kandydatów (`title ~ q || search_text ~ q`, ADR-0023).
 * Ten moduł tylko ustawia ich kolejność i wycina fragment do pokazania.
 */

/** Fragment tekstu do pokazania. `hit` = trafienie frazy; `start` = pozycja w oryginale. */
export interface TextSegment {
  text: string
  hit: boolean
  start: number
}

/**
 * Pozycja trafienia (im niższa, tym wyżej):
 * 0 - tytuł zaczyna się od frazy, 1 - tytuł zawiera frazę,
 * 2 - fraza jest w wersie/treści, 3 - pozostali kandydaci z serwera.
 */
export type HitTier = 0 | 1 | 2 | 3

/** Pola przeszukiwane w rekordzie: tytuł i wersy treści (dla modlitw: linie `body`). */
export interface SearchFields {
  title: string
  lines: readonly string[]
}

export interface SearchHit<T> {
  item: T
  tier: HitTier
  /** Tytuł z podświetleniem; bez trafienia w tytule - jeden zwykły fragment. */
  titleSegments: TextSegment[]
  /** Wers z frazą, skrócony do ~80 znaków (tylko tier 2). */
  snippet: TextSegment[] | null
}

const COMBINING_MARKS = /[̀-ͯ]/g
const SEPARATOR_RUN = /[^\p{L}\p{N}]+/gu
const WORD_CHAR = /[\p{L}\p{N}]/u
const SNIPPET_LENGTH = 80

/**
 * Składa tekst do porównań: małe litery, bez diakrytyków, `ł` → `l`,
 * każdy ciąg znaków niebędących literą ani cyfrą to jedna spacja.
 */
export const normalizeSearchTerm = (value: string): string =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .replace(/ł/g, 'l')
    .replace(SEPARATOR_RUN, ' ')
    .trim()

interface FoldedText {
  norm: string
  /** Dla każdej jednostki UTF-16 `norm`: początek i koniec odpowiadającego fragmentu oryginału. */
  starts: number[]
  ends: number[]
}

/**
 * To samo co `normalizeSearchTerm`, ale z mapą pozycji z powrotem do oryginału
 * (NFD zmienia długość tekstu, więc indeksów nie wolno przenosić wprost).
 */
const foldWithMap = (text: string): FoldedText => {
  let norm = ''
  const starts: number[] = []
  const ends: number[] = []
  let separator: { start: number; end: number } | null = null

  const emit = (char: string, start: number, end: number): void => {
    norm += char
    for (let unit = 0; unit < char.length; unit += 1) {
      starts.push(start)
      ends.push(end)
    }
  }

  let offset = 0
  for (const original of text) {
    const from = offset
    offset += original.length
    const folded = original.toLowerCase().normalize('NFD').replace(COMBINING_MARKS, '').replace(/ł/g, 'l')
    for (const char of folded) {
      if (WORD_CHAR.test(char)) {
        if (separator && norm.length > 0) emit(' ', separator.start, separator.end)
        separator = null
        emit(char, from, offset)
      } else {
        separator = separator ? { start: separator.start, end: offset } : { start: from, end: offset }
      }
    }
  }
  return { norm, starts, ends }
}

/** Zakresy `[początek, koniec)` w oryginale dla wszystkich wystąpień frazy. */
const rangesOf = (text: string, query: string): Array<[number, number]> => {
  const needle = normalizeSearchTerm(query)
  if (!needle) return []
  const { norm, starts, ends } = foldWithMap(text)
  const ranges: Array<[number, number]> = []
  let index = norm.indexOf(needle)
  while (index >= 0) {
    ranges.push([starts[index] ?? 0, ends[index + needle.length - 1] ?? text.length])
    index = norm.indexOf(needle, index + needle.length)
  }
  return ranges
}

const segmentsFromRanges = (
  text: string,
  ranges: ReadonlyArray<readonly [number, number]>,
): TextSegment[] => {
  const segments: TextSegment[] = []
  let cursor = 0
  for (const [start, end] of ranges) {
    if (start > cursor) segments.push({ text: text.slice(cursor, start), hit: false, start: cursor })
    segments.push({ text: text.slice(start, end), hit: true, start })
    cursor = end
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), hit: false, start: cursor })
  return segments
}

/** Cały tekst z podświetleniem wszystkich wystąpień frazy (np. tytuł). */
export const highlightSegments = (text: string, query: string): TextSegment[] =>
  segmentsFromRanges(text, rangesOf(text, query))

/**
 * Okno wokół trafienia o długości ~`maxLength`. Przycina do granicy słowa,
 * a wielokropki dokłada tylko tam, gdzie tekst jest urwany.
 */
const windowAround = (text: string, hitStart: number, hitEnd: number, maxLength: number): TextSegment[] => {
  const budget = Math.max(0, maxLength - (hitEnd - hitStart))
  const right = Math.min(text.length - hitEnd, budget - Math.min(hitStart, Math.floor(budget / 2)))
  const left = Math.min(hitStart, budget - right)
  let start = hitStart - left
  let end = hitEnd + right

  if (start > 0 && text[start - 1] !== ' ' && text[start] !== ' ') {
    const space = text.indexOf(' ', start)
    if (space !== -1 && space < hitStart) start = space + 1
  }
  if (end < text.length && text[end] !== ' ' && text[end - 1] !== ' ') {
    const space = text.lastIndexOf(' ', end - 1)
    if (space > hitEnd) end = space
  }
  while (start < hitStart && text[start] === ' ') start += 1
  while (end > hitEnd && text[end - 1] === ' ') end -= 1

  const before = (start > 0 ? '…' : '') + text.slice(start, hitStart)
  const after = text.slice(hitEnd, end) + (end < text.length ? '…' : '')
  return [
    { text: before, hit: false, start },
    { text: text.slice(hitStart, hitEnd), hit: true, start: hitStart },
    { text: after, hit: false, start: hitEnd },
  ].filter((segment) => segment.text !== '')
}

/**
 * Fragment tekstu (np. wersu) z pierwszym trafieniem frazy, skrócony do ~`maxLength`.
 * `null`, gdy fraza nie występuje.
 */
export const matchSnippet = (
  text: string,
  query: string,
  maxLength = SNIPPET_LENGTH,
): TextSegment[] | null => {
  const [range] = rangesOf(text, query)
  if (!range) return null
  return windowAround(text, range[0], range[1], maxLength)
}

interface IndexedRecord {
  title: string
  lines: readonly string[]
  normalizedTitle: string
  normalizedLines: string[]
}

/** Znormalizowany indeks rekordu liczony raz; kluczem jest obiekt rekordu z listy. */
const indexes = new WeakMap<object, IndexedRecord>()

const indexOf = <T extends object>(item: T, fields: (item: T) => SearchFields): IndexedRecord => {
  const cached = indexes.get(item)
  if (cached) return cached
  const source = fields(item)
  const record: IndexedRecord = {
    title: source.title,
    lines: source.lines,
    normalizedTitle: normalizeSearchTerm(source.title),
    normalizedLines: source.lines.map((line) => normalizeSearchTerm(line)),
  }
  indexes.set(item, record)
  return record
}

const plainTitle = (title: string): TextSegment[] => (title ? [{ text: title, hit: false, start: 0 }] : [])

/**
 * Ustawia rekordy według trafności frazy. Bez frazy zwraca wejście w tej samej kolejności.
 * Wewnątrz jednej grupy kolejność wejściowa (sortowanie z serwera) zostaje bez zmian.
 */
export const rankSearchHits = <T extends object>(
  items: readonly T[],
  query: string,
  fields: (item: T) => SearchFields,
): SearchHit<T>[] => {
  const needle = normalizeSearchTerm(query)
  const ranked = items.map((item, order) => {
    const record = indexOf(item, fields)
    if (!needle) {
      return {
        order,
        hit: { item, tier: 3 as HitTier, titleSegments: plainTitle(record.title), snippet: null },
      }
    }
    if (record.normalizedTitle.startsWith(needle)) {
      return {
        order,
        hit: {
          item,
          tier: 0 as HitTier,
          titleSegments: highlightSegments(record.title, query),
          snippet: null,
        },
      }
    }
    if (record.normalizedTitle.includes(needle)) {
      return {
        order,
        hit: {
          item,
          tier: 1 as HitTier,
          titleSegments: highlightSegments(record.title, query),
          snippet: null,
        },
      }
    }
    const lineIndex = record.normalizedLines.findIndex((line) => line.includes(needle))
    if (lineIndex >= 0) {
      const snippet = matchSnippet(record.lines[lineIndex] ?? '', query)
      return { order, hit: { item, tier: 2 as HitTier, titleSegments: plainTitle(record.title), snippet } }
    }
    return {
      order,
      hit: { item, tier: 3 as HitTier, titleSegments: plainTitle(record.title), snippet: null },
    }
  })
  return ranked.sort((a, b) => a.hit.tier - b.hit.tier || a.order - b.order).map((entry) => entry.hit)
}
