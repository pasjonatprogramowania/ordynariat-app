import { describe, expect, it } from 'vitest'
import {
  highlightSegments,
  matchesSearchText,
  matchSnippet,
  normalizeSearchTerm,
  rankSearchHits,
  type TextSegment,
} from './search.js'

const joined = (segments: TextSegment[]): string => segments.map((segment) => segment.text).join('')
const hitTexts = (segments: TextSegment[]): string[] =>
  segments.filter((segment) => segment.hit).map((segment) => segment.text)

/** Deterministyczny generator tekstów (bez zależności, bez losowości między przebiegami). */
const ALPHABET = 'aAzZółŁśŚęĘąĄćĆńŃóÓżŻźŹ ,.!?-–()\n\t0123456789'
const sampleText = (seed: number, length: number): string => {
  let state = seed
  let out = ''
  for (let index = 0; index < length; index += 1) {
    state = (state * 1103515245 + 12345) & 0x7fffffff
    out += ALPHABET[state % ALPHABET.length]
  }
  return out
}
const SAMPLES = Array.from({ length: 200 }, (_, index) => sampleText(index + 1, 1 + (index % 70)))

describe('normalizeSearchTerm', () => {
  it('ignoruje wielkość liter, polskie znaki i interpunkcję', () => {
    expect(normalizeSearchTerm('Pan, kiedyś  stanął!')).toBe('pan kiedys stanal')
    expect(normalizeSearchTerm('ŁÓDŹ')).toBe('lodz')
  })

  it('zwija spacje i przycina brzegi', () => {
    expect(normalizeSearchTerm('  Zdrowaś   Maryjo  ')).toBe('zdrowas maryjo')
  })

  it('końcowe sigma i sigma w środku słowa składają się tak samo', () => {
    expect(normalizeSearchTerm('ΟΔΟΣ')).toBe(normalizeSearchTerm('οδος'))
    expect(
      highlightSegments('ΟΔΟΣ', 'οδος')
        .filter((segment) => segment.hit)
        .map((segment) => segment.text),
    ).toEqual(['ΟΔΟΣ'])
  })

  it('jest idempotentna', () => {
    for (const sample of SAMPLES) {
      const once = normalizeSearchTerm(sample)
      expect(normalizeSearchTerm(once)).toBe(once)
    }
  })
})

describe('highlightSegments', () => {
  it('podświetla fragment z polskimi znakami, zachowując oryginalny tekst', () => {
    const segments = highlightSegments('Żółty kwiat', 'zolty')

    expect(hitTexts(segments)).toEqual(['Żółty'])
    expect(joined(segments)).toBe('Żółty kwiat')
  })

  it('podświetla wszystkie wystąpienia frazy w tytule', () => {
    const segments = highlightSegments('Ojcze nasz, ojcze', 'ojcze')

    expect(hitTexts(segments)).toEqual(['Ojcze', 'ojcze'])
  })

  it('bez trafienia zwraca cały tekst jako zwykły fragment', () => {
    expect(highlightSegments('Barka', 'różaniec')).toEqual([{ text: 'Barka', hit: false, start: 0 }])
  })

  it('dla każdego przebiegu składa się do oryginału, a trafienia pasują do frazy', () => {
    for (const sample of SAMPLES) {
      const query = sample.slice(2, 9)
      const segments = highlightSegments(sample, query)
      expect(joined(segments)).toBe(sample)
      for (const hit of hitTexts(segments)) {
        expect(normalizeSearchTerm(hit)).toBe(normalizeSearchTerm(query))
      }
    }
  })
})

describe('matchSnippet', () => {
  const verse = 'Pan kiedyś stanął nad brzegiem, a wokół morze szumiało i ptaki śpiewały wesoło wszędzie'

  it('zwraca wers z podświetloną frazą bez wielkich zmian, gdy mieści się w limicie', () => {
    const segments = matchSnippet('Pan kiedyś stanął', 'kiedys')

    expect(segments).not.toBeNull()
    expect(hitTexts(segments ?? [])).toEqual(['kiedyś'])
    expect(joined(segments ?? [])).toBe('Pan kiedyś stanął')
  })

  it('przycina długi wers do ~80 znaków z wielokropkiem po obu stronach', () => {
    const segments = matchSnippet(verse, 'brzegiem')

    expect(segments).not.toBeNull()
    const text = joined(segments ?? [])
    expect(hitTexts(segments ?? [])).toEqual(['brzegiem'])
    expect(text.length).toBeLessThanOrEqual(84)
    expect(text.startsWith('…')).toBe(false)
    expect(text.endsWith('…')).toBe(true)
  })

  it('dokłada wielokropek z początku, gdy trafienie jest na końcu wersu', () => {
    const segments = matchSnippet(verse, 'wszedzie')

    expect(joined(segments ?? [])).toMatch(/^…/)
    expect(hitTexts(segments ?? [])).toEqual(['wszędzie'])
  })

  it('podświetla wszystkie wystąpienia frazy mieszczące się w oknie', () => {
    const segments = matchSnippet('Pan kiedyś stanął, a potem znów stanął nad brzegiem', 'stanal')

    expect(hitTexts(segments ?? [])).toEqual(['stanął', 'stanął'])
  })

  it('dokłada wielokropek z obu stron, gdy wers jest dłuższy niż okno', () => {
    const left =
      'Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore'
    const right = 'et dolore magna aliqua ut enim ad minim veniam quis nostrud exercitation ullamco laboris'
    const segments = matchSnippet(`${left} brzegiem ${right}`, 'brzegiem')

    expect(joined(segments ?? [])).toMatch(/^….*…$/)
    expect(hitTexts(segments ?? [])).toEqual(['brzegiem'])
  })

  it('zwraca null, gdy fraza nie występuje', () => {
    expect(matchSnippet(verse, 'różaniec')).toBeNull()
  })

  it('zawsze zawiera frazę, także w przypadkowych tekstach', () => {
    for (const sample of SAMPLES) {
      const query = sample.slice(5, 11)
      const segments = matchSnippet(sample, query)
      if (
        normalizeSearchTerm(query) === '' ||
        normalizeSearchTerm(sample).indexOf(normalizeSearchTerm(query)) < 0
      ) {
        expect(segments).toBeNull()
        continue
      }
      expect(segments).not.toBeNull()
      expect(hitTexts(segments ?? []).length).toBeGreaterThanOrEqual(1)
      for (const hit of hitTexts(segments ?? [])) {
        expect(normalizeSearchTerm(hit)).toBe(normalizeSearchTerm(query))
      }
    }
  })
})

describe('matchesSearchText', () => {
  it('znajduje frazę przechodzącą przez koniec wersu, jak w search_text na serwerze', () => {
    expect(matchesSearchText(['Pan kiedyś stanął,', 'nad brzegiem jeziora'], 'stanal nad')).toBe(true)
  })

  it('ignoruje interpunkcję i wielkość liter po obu stronach', () => {
    expect(matchesSearchText(['Pan kiedyś stanął, a potem'], 'Stanął a potem')).toBe(true)
  })

  it('pusta fraza, brak trafienia i brak tekstów dają false', () => {
    expect(matchesSearchText(['Barka'], '')).toBe(false)
    expect(matchesSearchText(['Barka'], 'różaniec')).toBe(false)
    expect(matchesSearchText([], 'barka')).toBe(false)
  })
})

interface Song {
  id: string
  title: string
  lines: string[]
}

const fields = (song: Song) => ({ title: song.title, lines: song.lines })

describe('rankSearchHits', () => {
  it('bez frazy zachowuje kolejność wejściową', () => {
    const songs: Song[] = [
      { id: 'b', title: 'Barka', lines: [] },
      { id: 'a', title: 'Alleluja', lines: [] },
    ]

    const hits = rankSearchHits(songs, '', fields)

    expect(hits.map((hit) => hit.item.id)).toEqual(['b', 'a'])
    expect(hits.every((hit) => hit.snippet === null)).toBe(true)
  })

  it('ustawia pozycję z tytułem zaczynającym się od frazy przed trafieniem w środku tytułu', () => {
    const songs: Song[] = [
      { id: 'mid', title: 'Nad rozaniec', lines: [] },
      { id: 'start', title: 'Różaniec', lines: [] },
    ]

    const hits = rankSearchHits(songs, 'rozaniec', fields)

    expect(hits.map((hit) => hit.item.id)).toEqual(['start', 'mid'])
  })

  it('trafienie w tytule jest wyżej niż trafienie tylko w wersie, nawet gdy jest dalej na liście', () => {
    const songs: Song[] = [
      { id: 'verse', title: 'Pieśń wieczorna', lines: ['Pan stanął nad brzegiem jeziora'] },
      { id: 'title', title: 'Nad brzegiem', lines: [] },
    ]

    const hits = rankSearchHits(songs, 'brzegiem', fields)

    expect(hits.map((hit) => hit.item.id)).toEqual(['title', 'verse'])
  })

  it('dla trafienia w środku zwrotki zwraca wers z podświetloną frazą', () => {
    const songs: Song[] = [
      { id: 'ref', title: 'Refren', lines: ['Hosanna'] },
      {
        id: 'barka',
        title: 'Barka',
        lines: ['Pan kiedyś stanął nad brzegiem', 'I zawołał do rybaków', 'Pójdźcie za mną łowić ludzi'],
      },
    ]

    const hits = rankSearchHits(songs, 'stanal nad', fields)

    expect(hits[0]?.item.id).toBe('barka')
    expect(hitTexts(hits[0]?.snippet ?? [])).toEqual(['stanął nad'])
  })

  it('wynik po tytule innej pozycji z tą samą frazą jest wyżej niż trafienie w wersie', () => {
    const songs: Song[] = [
      { id: 'verse', title: 'Hymn', lines: ['wielka miłość Boża'] },
      { id: 'title', title: 'Miłość', lines: [] },
    ]

    const hits = rankSearchHits(songs, 'miłość', fields)

    expect(hits.map((hit) => hit.item.id)).toEqual(['title', 'verse'])
  })

  it('zachowuje kolejność wejściową wewnątrz tej samej grupy', () => {
    const songs: Song[] = [
      { id: 'first', title: 'Pieśń pierwsza', lines: ['to jest zwrotka'] },
      { id: 'second', title: 'Pieśń druga', lines: ['tu też jest zwrotka'] },
    ]

    const hits = rankSearchHits(songs, 'zwrotka', fields)

    expect(hits.map((hit) => hit.item.id)).toEqual(['first', 'second'])
  })

  it('obsługuje fraza bez polskich znaków dla tytułu z diakrytykami', () => {
    const songs: Song[] = [{ id: 'zolty', title: 'Żółty kwiat', lines: [] }]

    const [hit] = rankSearchHits(songs, 'zolty', fields)

    expect(hit?.titleSegments.filter((segment) => segment.hit).map((segment) => segment.text)).toEqual([
      'Żółty',
    ])
  })

  it('fraza przechodząca przez koniec wersu daje trafienie w treści z fragmentem, a nie bez fragmentu', () => {
    const songs: Song[] = [
      { id: 'barka', title: 'Barka', lines: ['Pan kiedyś stanął,', 'nad brzegiem jeziora'] },
    ]

    const [hit] = rankSearchHits(songs, 'stanal nad', fields)

    expect(hit?.tier).toBe(2)
    expect(joined(hit?.snippet ?? [])).toBe('Pan kiedyś stanął, nad brzegiem jeziora')
    expect(hitTexts(hit?.snippet ?? [])).toEqual(['stanął, nad'])
  })
})
