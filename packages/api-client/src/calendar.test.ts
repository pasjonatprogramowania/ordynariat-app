import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPocketBaseClient } from './client.js'
import { CalendarRepository } from './repositories.js'
import { installFetch, jsonResponse, pbError } from './testing.js'

const BASE = 'http://pb.test'

const client = () => createPocketBaseClient({ baseUrl: BASE, retries: 0 })

const calendar = () => new CalendarRepository(client())

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('CalendarRepository.feedUrl', () => {
  it('woła właściwą ścieżkę i zwraca url', async () => {
    const { calls } = installFetch(() => jsonResponse({ url: 'https://pb.test/cal/p1/feed.ics' }))

    const result = await calendar().feedUrl('p1')

    expect(result.ok).toBe(true)
    if (result.ok) expect(result.data).toBe('https://pb.test/cal/p1/feed.ics')
    const url = new URL(calls[0]?.url ?? '')
    expect(url.pathname).toBe('/api/ordynariat/ical/link/p1')
  })

  it('mapuje 401 na błąd unauthorized', async () => {
    installFetch(() => pbError(401))

    const result = await calendar().feedUrl('p1')

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.kind).toBe('unauthorized')
  })

  it('mapuje 500 na błąd serwera', async () => {
    installFetch(() => pbError(500))

    const result = await calendar().feedUrl('p1')

    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.kind).toBe('server')
  })
})

describe('CalendarRepository.eventIcsUrl', () => {
  it('zamienia feed.ics na adres wydarzenia', () => {
    const url = calendar().eventIcsUrl('https://pb.test/cal/p1/feed.ics', 'e1')

    expect(url).toBe('https://pb.test/cal/p1/event/e1.ics')
  })

  it('zwraca null dla adresu niebędącego feedem', () => {
    expect(calendar().eventIcsUrl('https://pb.test/cal/p1/calendar.json', 'e1')).toBeNull()
    expect(calendar().eventIcsUrl('https://pb.test/cal/p1/feed.ics?token=a', 'e1')).toBeNull()
  })
})
