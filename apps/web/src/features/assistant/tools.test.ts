import { describe, expect, it, vi } from 'vitest'

vi.mock('@/stores/session', () => ({
  sessionClient: { url: 'http://api.test', authToken: 'token-test' },
}))

const { assistantTools, parseSearchResponse } = await import('./tools')

const result = (i: number) => ({ title: `Wynik ${i}`, url: `https://example.org/${i}`, snippet: 'opis' })

describe('web_search (ADR-0064 pkt 3)', () => {
  it('przepuszcza maks. 5 poprawnych wyników i odrzuca resztę', () => {
    const parsed = parseSearchResponse({
      results: [...Array.from({ length: 7 }, (_, i) => result(i)), { title: 'brak adresu' }, null],
    })
    expect(parsed).toEqual({ results: Array.from({ length: 5 }, (_, i) => result(i)) })
  })

  it('odpowiedź bez listy wyników daje czytelny błąd', () => {
    expect(parseSearchResponse({ results: 'nie lista' })).toEqual({
      error: 'Wyszukiwanie nie zwróciło wyników.',
    })
    expect(parseSearchResponse(null)).toEqual({ error: 'Wyszukiwanie nie zwróciło wyników.' })
  })
})

describe('zestaw narzędzi wg trybu (ADR-0064, ADR-0077)', () => {
  it('tryb lokalny nie wystawia web_search, a narzędzia na urządzeniu zostają', () => {
    expect(assistantTools(true).map((tool) => tool.name)).toEqual([
      'search_documents',
      'find_nearby_points',
      'today_plan',
      'open_page',
    ])
  })

  it('tryb z chmurą wystawia web_search i dokumenty, bez danych z urządzenia', () => {
    expect(assistantTools(false).map((tool) => tool.name)).toEqual(['web_search', 'search_documents'])
  })
})
