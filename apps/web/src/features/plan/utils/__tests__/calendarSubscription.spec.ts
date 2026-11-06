import { describe, expect, it } from 'vitest'
import { googleSubscribeUrl, PLAN_ICS_FILENAME, resolveFeedOrigin, webcalUrl } from '../calendarSubscription'

const FEED = 'https://example.org/api/ordynariat/ical/tok123/feed.ics'

describe('webcalUrl', () => {
  it('zamienia https na webcal i zachowuje ścieżkę', () => {
    expect(webcalUrl(FEED)).toBe('webcal://example.org/api/ordynariat/ical/tok123/feed.ics')
  })

  it('obsługuje http', () => {
    expect(webcalUrl('http://localhost:8090/api/ordynariat/ical/t/feed.ics')).toBe(
      'webcal://localhost:8090/api/ordynariat/ical/t/feed.ics',
    )
  })

  it('odrzuca inny schemat i puste wejście', () => {
    expect(webcalUrl('ftp://example.org/feed.ics')).toBeNull()
    expect(webcalUrl('')).toBeNull()
    expect(webcalUrl(null)).toBeNull()
  })
})

describe('googleSubscribeUrl', () => {
  it('koduje webcal w parametrze cid', () => {
    const url = googleSubscribeUrl(FEED)

    expect(url).toMatch(/^https:\/\/calendar\.google\.com\/calendar\/render\?cid=/)
    expect(decodeURIComponent(url ?? '')).toContain(
      'webcal://example.org/api/ordynariat/ical/tok123/feed.ics',
    )
  })

  it('zwraca null bez poprawnego feedu', () => {
    expect(googleSubscribeUrl('nie-url')).toBeNull()
  })
})

it('nazwa pliku nie zawiera tokenu ani danych osobowych', () => {
  expect(PLAN_ICS_FILENAME).toBe('plan-pielgrzymki.ics')
})

describe('resolveFeedOrigin', () => {
  const FEED_PATH = '/api/ordynariat/ical/tok123/feed.ics'

  it('podmienia wewnętrzny origin na domenę strony', () => {
    expect(
      resolveFeedOrigin(
        'http://localhost:8090/api/ordynariat/ical/tok123/feed.ics',
        'https://pielgrzymka.example.org',
        'https://pielgrzymka.example.org',
      ),
    ).toBe('https://pielgrzymka.example.org/api/ordynariat/ical/tok123/feed.ics')
  })

  it('w APK używa publicznego originu feedu, gdy strona i API mają różne originy', () => {
    expect(
      resolveFeedOrigin(
        `http://localhost${FEED_PATH}`,
        'http://localhost',
        'http://10.0.2.2:8080',
        'https://pielgrzymka.example.org',
      ),
    ).toBe(`https://pielgrzymka.example.org${FEED_PATH}`)
  })

  it('bez publicznego originu w APK używa adresu API zamiast localhost', () => {
    expect(
      resolveFeedOrigin(`http://localhost${FEED_PATH}`, 'http://localhost', 'http://10.0.2.2:8080'),
    ).toBe(`http://10.0.2.2:8080${FEED_PATH}`)
  })

  it('ignoruje niepoprawny publiczny origin i wraca do adresu API', () => {
    expect(
      resolveFeedOrigin(
        `http://localhost${FEED_PATH}`,
        'http://localhost',
        'http://10.0.2.2:8080',
        'nie-url',
      ),
    ).toBe(`http://10.0.2.2:8080${FEED_PATH}`)
  })

  it('zostawia adres API, gdy strona i API mają różne originy (dev)', () => {
    const feed = 'http://localhost:8090/api/ordynariat/ical/tok123/feed.ics'
    expect(resolveFeedOrigin(feed, 'http://localhost:5173', 'http://localhost:8090')).toBe(feed)
  })

  it('nie podmienia originu, gdy strona jest publicznym API', () => {
    expect(
      resolveFeedOrigin(
        'http://localhost:8090/api/ordynariat/ical/tok123/feed.ics',
        'https://pielgrzymka.example.org',
        'https://pielgrzymka.example.org',
        'https://feed.example.org',
      ),
    ).toBe('https://pielgrzymka.example.org/api/ordynariat/ical/tok123/feed.ics')
  })

  it('zostawia niepoprawny adres bez zmian', () => {
    expect(resolveFeedOrigin('nie-url', 'https://example.org', 'https://example.org')).toBe('nie-url')
  })

  it('Cordova: strona i API mają różne originy, więc feed zostaje przy API', () => {
    const feed = 'http://10.0.2.2:8080/api/ordynariat/ical/tok123/feed.ics'
    expect(resolveFeedOrigin(feed, 'http://localhost', 'http://10.0.2.2:8080')).toBe(feed)
  })
})
