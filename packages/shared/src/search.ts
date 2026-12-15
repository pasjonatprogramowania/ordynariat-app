/**
 * Wyszukiwanie po stronie klienta: ranking tytuł > treść, fragment wersu
 * i podświetlenie frazy (issue #361). Czysta logika, bez Vue i DOM.
 *
 * Serwer nadal zawęża kandydatów (`title ~ q || search_text ~ q`, ADR-0023).
 * Ten moduł tylko ustawia ich kolejność i wycina fragment do pokazania.
 */

/** Fragment tekstu do pokazania. `hit` = trafienie frazy; `start` = pozycja w tekście wyświetlanym. */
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
 * Małe litery bez diakrytyków. `toLowerCase` zwraca końcowe `ς` tylko w pełnym
 * ciągu, a dla pojedynczego znaku zawsze `σ` - składamy oba do `σ`, żeby
 * wynik nie zależał od tego, czy tekst jest liczony w całości, czy znak po znaku.
 */
const foldCase = (value: string): string =>
  value.toLowerCase().normalize('NFD').replace(COMBINING_MARKS, '').replace(/ł/g, 'l').replace(/ς/g, 'σ')

/**
 * Składa tekst do porównań: małe litery, bez diakrytyków, `ł` → `l`,
 * każdy ciąg znaków niebędących literą ani cyfrą to jedna spacja.
 */
export const normalizeSearchTerm = (value: string): string =>
  foldCase(value).replace(SEPARATOR_RUN, ' ').trim()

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
    for (const char of foldCase(original)) {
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
 * Granice okna wokół trafienia o długości ~`maxLength`. Przycina do granicy słowa,
 * nigdy nie odcina trafienia; wielokropek dokłada wywołujący tam, gdzie tekst jest urwany.
 */
const snippetBounds = (
  text: string,
  hitStart: number,
  hitEnd: number,
  maxLength: number,
): { from: number; to: number } => {
  const budget = Math.max(0, maxLength - (hitEnd - hitStart))
  const right = Math.min(text.length - hitEnd, budget - Math.min(hitStart, Math.floor(budget / 2)))
  const left = Math.min(hitStart, budget - right)
  let from = hitStart - left
  let to = hitEnd + right

  if (from > 0 && text[from - 1] !== ' ' && text[from] !== ' ') {
    const space = text.indexOf(' ', from)
    if (space !== -1 && space < hitStart) from = space + 1
  }
  if (to < text.length && text[to] !== ' ' && text[to - 1] !== ' ') {
    const space = text.lastIndexOf(' ', to - 1)
    if (space > hitEnd) to = space
  }
  while (from < hitStart && text[from] === ' ') from += 1
  while (to > hitEnd && text[to - 1] === ' ') to -= 1
  return { from, to }
}

/**
 * Fragment tekstu (np. wersu) z trafieniami frazy w oknie ~`maxLength` znaków,
 * z wielokropkiem tam, gdzie tekst jest urwany. `null`, gdy fraza nie występuje.
 */
export const matchSnippet = (
  text: string,
  query: string,
  maxLength = SNIPPET_LENGTH,
): TextSegment[] | null => {
  const ranges = rangesOf(text, query)
  const first = ranges[0]
  if (!first) return null
  const { from, to } = snippetBounds(text, first[0], first[1], maxLength)
  const prefix = from > 0 ? '…' : ''
  const shown = prefix + text.slice(from, to) + (to < text.length ? '…' : '')
  const shift = prefix.length - from
  const inWindow = ranges
    .filter(([start, end]) => start >= from && end <= to)
    .map(([start, end]): [number, number] => [start + shift, end + shift])
  return segmentsFromRanges(shown, inWindow)
}

interface IndexedRecord {
  title: string
  lines: readonly string[]
  normalizedTitle: string
  /** Liczone dopiero, gdy tytuł nie pasuje (większość trafień to tytuły). */
  normalizedLines: string[] | null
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
    normalizedLines: null,
  }
  indexes.set(item, record)
  return record
}

const normalizedLinesOf = (record: IndexedRecord): string[] => {
  record.normalizedLines ??= record.lines.map((line) => normalizeSearchTerm(line))
  return record.normalizedLines
}

const plainTitle = (title: string): TextSegment[] => (title ? [{ text: title, hit: false, start: 0 }] : [])

interface Placement {
  tier: HitTier
  snippet: TextSegment[] | null
}

/** Ustala pozycję rekordu: tytuł przed treścią, a w treści pierwszy wers z frazą. */
const placeHit = (record: IndexedRecord, query: string, needle: string): Placement => {
  if (!needle) return { tier: 3, snippet: null }
  if (record.normalizedTitle.startsWith(needle)) return { tier: 0, snippet: null }
  if (record.normalizedTitle.includes(needle)) return { tier: 1, snippet: null }
  const lineIndex = normalizedLinesOf(record).findIndex((line) => line.includes(needle))
  if (lineIndex >= 0) return { tier: 2, snippet: matchSnippet(record.lines[lineIndex] ?? '', query) }
  // Fraza może przechodzić przez koniec wersu (serwer łączy wersy spacją): fragment liczymy z całej treści.
  if (!normalizedLinesOf(record).filter(Boolean).join(' ').includes(needle)) return { tier: 3, snippet: null }
  return { tier: 2, snippet: matchSnippet(record.lines.join(' '), query) }
}

/**
 * Czy fraza występuje w tekstach pola (np. wersy pieśni). Teksty łączy spacja, tak jak
 * `search_text` na serwerze, więc fraza może przechodzić przez koniec wersu.
 * Interpunkcja i wielkość liter nie mają znaczenia (jak w `normalizeSearchTerm`).
 */
export const matchesSearchText = (texts: readonly string[], query: string): boolean => {
  const needle = normalizeSearchTerm(query)
  if (!needle) return false
  return normalizeSearchTerm(texts.join(' ')).includes(needle)
}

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
    const { tier, snippet } = placeHit(record, query, needle)
    const titleSegments = tier <= 1 ? highlightSegments(record.title, query) : plainTitle(record.title)
    const hit: SearchHit<T> = { item, tier, titleSegments, snippet }
    return { order, hit }
  })
  return ranked.sort((a, b) => a.hit.tier - b.hit.tier || a.order - b.order).map((entry) => entry.hit)
}
