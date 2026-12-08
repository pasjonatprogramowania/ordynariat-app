import type { Prayer, Song } from '@ordynariat/shared'
import { describe, expect, it } from 'vitest'
import {
  filterPrayers,
  filterSongs,
  normalizeSearch,
  prayerCategoryList,
  prayerSearchFields,
  songSearchFields,
  topSongTags,
} from '../library'

const song = (overrides: Partial<Song> & Pick<Song, 'id' | 'title'>): Song => ({
  pilgrimage: 'pil-1',
  slug: overrides.id,
  lines: [],
  isPublished: true,
  ...overrides,
})

const songs: Song[] = [
  song({
    id: 'song-1',
    title: 'Różaniec',
    category: 'Maryjne',
    tags: ['Tradycyjne'],
    lines: [{ text: 'Zdrowaś Maryjo, łaski pełna', chords: '' }],
  }),
  song({
    id: 'song-2',
    title: 'Barka',
    tags: ['Tradycyjne', 'Eucharystyczne'],
    lines: [{ text: 'Pan kiedyś stanął nad brzegiem', chords: '' }],
  }),
  song({ id: 'song-3', title: 'Alleluja', tags: ['Eucharystyczne'] }),
  song({ id: 'song-4', title: 'Matko Boska', tags: ['tradycyjne'] }),
]

const prayer = (overrides: Partial<Prayer> & Pick<Prayer, 'id' | 'title'>): Prayer => ({
  pilgrimage: 'pil-1',
  slug: overrides.id,
  body: '',
  isPublished: true,
  ...overrides,
})

const prayers: Prayer[] = [
  prayer({
    id: 'prayer-1',
    title: 'Różaniec',
    category: 'Mariackie',
    body: 'Zdrowaś Maryjo, łaski pełna',
  }),
  prayer({
    id: 'prayer-2',
    title: 'Ojcze nasz',
    category: 'Podstawowe',
    body: 'Ojcze nasz, któryś jest w niebie',
  }),
]

describe('normalizeSearch', () => {
  it('ignoruje wielkość liter i polskie znaki', () => {
    expect(normalizeSearch('Różaniec')).toBe('rozaniec')
    expect(normalizeSearch('ŁÓDŹ')).toBe('lodz')
  })
})

describe('filterSongs', () => {
  it('szuka po tytule bez wielkości liter i polskich znaków', () => {
    expect(filterSongs(songs, 'rozaniec').map((item) => item.id)).toEqual(['song-1'])
  })

  it('szuka po tekście pieśni', () => {
    expect(filterSongs(songs, 'ZDROWAS').map((item) => item.id)).toEqual(['song-1'])
  })

  it('szuka po tagach', () => {
    expect(filterSongs(songs, 'eucharystyczne').map((item) => item.id)).toEqual(['song-2', 'song-3'])
  })

  it('wymaga wszystkich wybranych tagów (AND)', () => {
    expect(filterSongs(songs, '', ['Tradycyjne', 'Eucharystyczne']).map((item) => item.id)).toEqual([
      'song-2',
    ])
  })

  it('łączy tagi różniące się wielkością liter', () => {
    expect(filterSongs(songs, '', ['tradycyjne']).map((item) => item.id)).toEqual([
      'song-1',
      'song-2',
      'song-4',
    ])
  })

  it('bez frazy i tagów zwraca całą listę', () => {
    expect(filterSongs(songs)).toHaveLength(songs.length)
  })
})

describe('topSongTags', () => {
  it('zwraca najczęstsze tagi w oryginalnej pisowni', () => {
    expect(topSongTags(songs)).toEqual(['Tradycyjne', 'Eucharystyczne'])
  })

  it('ogranicza listę do 12 tagów', () => {
    const many = Array.from({ length: 13 }, (_, index) =>
      song({ id: `song-${index}`, title: `Pieśń ${index}`, tags: [`tag-${index}`] }),
    )

    expect(topSongTags(many)).toHaveLength(12)
  })
})

describe('filterPrayers', () => {
  it('szuka po tytule i treści', () => {
    expect(filterPrayers(prayers, 'rozaniec').map((item) => item.id)).toEqual(['prayer-1'])
    expect(filterPrayers(prayers, 'niebie').map((item) => item.id)).toEqual(['prayer-2'])
  })

  it('filtruje po kategoriach (OR)', () => {
    expect(filterPrayers(prayers, '', ['Mariackie']).map((item) => item.id)).toEqual(['prayer-1'])
    expect(filterPrayers(prayers, '', ['Mariackie', 'Podstawowe']).map((item) => item.id)).toEqual([
      'prayer-1',
      'prayer-2',
    ])
  })

  it('bez frazy i kategorii zwraca całą listę', () => {
    expect(filterPrayers(prayers)).toHaveLength(prayers.length)
  })
})

describe('songSearchFields', () => {
  it('zwraca tytuł i tekst wersów pieśni', () => {
    expect(songSearchFields(songs[1] as Song)).toEqual({
      title: 'Barka',
      lines: ['Pan kiedyś stanął nad brzegiem'],
    })
  })
})

describe('prayerSearchFields', () => {
  it('dzieli treść modlitwy na wiersze', () => {
    const [first] = prayers
    expect(prayerSearchFields({ ...(first as Prayer), body: 'Linia pierwsza\r\nLinia druga' })).toEqual({
      title: 'Różaniec',
      lines: ['Linia pierwsza', 'Linia druga'],
    })
  })
})

describe('prayerCategoryList', () => {
  it('zwraca unikalne kategorie alfabetycznie', () => {
    const duplicate = prayer({ id: 'prayer-3', title: 'Anioł Pański', category: 'Mariackie' })

    expect(prayerCategoryList([...prayers, duplicate])).toEqual(['Mariackie', 'Podstawowe'])
  })
})
