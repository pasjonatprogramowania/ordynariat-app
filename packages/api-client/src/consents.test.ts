import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPocketBaseClient } from './client.js'
import { ConsentsAdminRepository } from './repositories.js'
import { installFetch, jsonResponse } from './testing.js'

const BASE = 'http://pb.test'

const client = () => createPocketBaseClient({ baseUrl: BASE, retries: 0 })
const repo = () => new ConsentsAdminRepository(client(), 'admin')

const participant = (overrides: Record<string, unknown> = {}) => ({
  id: 'u1',
  pilgrimage: 'p1',
  first_name: 'Jan',
  last_name: 'Kowalski',
  email: 'jan@example.com',
  phone: '+48 000 000 000',
  status: 'confirmed',
  consent_version: '2026-10-11-v1',
  consent_at: '2026-01-01T10:00:00.000Z',
  consent_source: 'paper',
  ...overrides,
})

const listBody = (items: unknown[]) =>
  jsonResponse({ page: 1, perPage: 10, totalItems: items.length, totalPages: 1, items })

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ConsentsAdminRepository - własny typ i sprzężenie', () => {
  it('mapuje zgodę własną (other) z nazwą i relacją użytkownika', async () => {
    installFetch(() => listBody([participant({ user: 'usr1', consent_custom_type: 'Zgoda na SMS' })]))

    const result = await repo().list({ pilgrimageId: 'p1', type: 'other', page: 1, perPage: 10 })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.items).toHaveLength(1)
    expect(result.data.items[0]).toMatchObject({
      participantId: 'u1',
      participantName: 'Kowalski Jan',
      userId: 'usr1',
      type: 'other',
      customType: 'Zgoda na SMS',
    })
  })

  it('nie zwraca zgody other, gdy brak własnej nazwy (przypadek negatywny)', async () => {
    installFetch(() => listBody([participant({ consent_processing: true })]))

    const result = await repo().list({ pilgrimageId: 'p1', type: 'other', page: 1, perPage: 10 })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.items).toHaveLength(0)
  })

  it('zapis papierowy other wysyła consent_custom_type', async () => {
    const { calls } = installFetch((call) => {
      if (call.method === 'PATCH') return jsonResponse(participant({ consent_custom_type: 'Zgoda na SMS' }))
      return listBody([])
    })

    const result = await repo().recordPaper({
      participantId: 'u1',
      type: 'other',
      customType: '  Zgoda na SMS ',
      acceptedAt: '2026-01-01T10:00:00.000Z',
      textVersion: '2026-10-11-v1',
    })

    expect(result.ok).toBe(true)
    const patch = calls.find((call) => call.method === 'PATCH')
    expect(patch?.body).toMatchObject({ consent_custom_type: 'Zgoda na SMS' })
  })

  it('filtruje listę po uczestniku', async () => {
    const { calls } = installFetch(() => listBody([]))

    await repo().list({ pilgrimageId: 'p1', participantId: 'u1', page: 1, perPage: 10 })

    const filter = new URL(calls[0]?.url ?? '').searchParams.get('filter') ?? ''
    expect(filter).toContain('pilgrimage = "p1"')
    expect(filter).toContain('id = "u1"')
  })

  it('wyszukuje po fragmencie nazwiska lub e-maila', async () => {
    const { calls } = installFetch(() => listBody([]))

    await repo().list({ pilgrimageId: 'p1', search: 'Kowal', page: 1, perPage: 10 })

    const filter = new URL(calls[0]?.url ?? '').searchParams.get('filter') ?? ''
    expect(filter).toContain('first_name ~ "Kowal"')
    expect(filter).toContain('last_name ~ "Kowal"')
    expect(filter).toContain('email ~ "Kowal"')
  })
})
