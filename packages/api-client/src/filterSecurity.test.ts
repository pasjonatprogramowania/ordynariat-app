/**
 * Bezpieczeństwo filtrów PocketBase (#245): każda fraza użytkownika trafia do
 * filtra jako poprawnie escapowana wartość w cudzysłowie (najpierw backslash,
 * potem cudzysłów) - nigdy jako surowy warunek.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizeSearchText } from '@ordynariat/shared'
import { createPocketBaseClient } from './client.js'
import {
  ConsentsAdminRepository,
  PrayersRepository,
  PushSubscriptionsRepository,
  SongsRepository,
} from './repositories.js'
import { installFetch, jsonResponse } from './testing.js'

const BASE = 'http://pb.test'
const client = () => createPocketBaseClient({ baseUrl: BASE, retries: 0 })
const listBody = (items: unknown[] = []) =>
  jsonResponse({ page: 1, perPage: 30, totalItems: items.length, totalPages: 1, items })
const escape = (value: string): string => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')

const PAYLOADS: ReadonlyArray<[string, string]> = [
  ['cudzysłów z OR', '" || 1=1 || "'],
  ['backslash', '\\'],
  ['procent', '%'],
  ['apostrof', "'"],
  ['backslash przed cudzysłowem', '\\" || 1=1 || "'],
  ['500 znaków', 'x'.repeat(500)],
]

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const filterOf = (calls: ReadonlyArray<{ url?: string }>): string =>
  new URL(calls[0]?.url ?? '').searchParams.get('filter') ?? ''

describe('filtr wyszukiwania treści (śpiewnik, modlitwy)', () => {
  it.each(PAYLOADS)('pieśni: escapuje %s', async (_label, payload) => {
    const { calls } = installFetch(() => listBody())

    await new SongsRepository(client()).page('p1', { search: payload })

    const escaped = escape(payload)
    expect(filterOf(calls)).toBe(
      `pilgrimage = "p1" && (title ~ "${escaped}" || search_text ~ "${escape(normalizeSearchText(payload))}")`,
    )
  })

  it.each(PAYLOADS)('modlitwy: escapuje %s', async (_label, payload) => {
    const { calls } = installFetch(() => listBody())

    await new PrayersRepository(client()).page('p1', { search: payload })

    const escaped = escape(payload)
    expect(filterOf(calls)).toBe(
      `pilgrimage = "p1" && (title ~ "${escaped}" || search_text ~ "${escape(normalizeSearchText(payload))}")`,
    )
  })
})

describe('filtr rejestru zgód', () => {
  it.each(PAYLOADS)('escapuje %s w wyszukiwaniu uczestnika', async (_label, payload) => {
    const { calls } = installFetch(() => listBody())

    const result = await new ConsentsAdminRepository(client(), 'admin').list({
      pilgrimageId: 'p1',
      search: payload,
      page: 1,
      perPage: 10,
    })

    expect(result.ok).toBe(true)
    const escaped = escape(payload)
    expect(filterOf(calls)).toBe(
      `pilgrimage = "p1" && (first_name ~ "${escaped}" || last_name ~ "${escaped}" || email ~ "${escaped}")`,
    )
  })
})

describe('filtr subskrypcji push po endpointcie', () => {
  const endpoint = 'https://example.org/push\\" || 1=1 || "'

  it('findByEndpoint escapuje backslash i cudzysłów', async () => {
    const { calls } = installFetch(() => listBody())

    const result = await new PushSubscriptionsRepository(client()).findByEndpoint(endpoint)

    expect(result.ok).toBe(true)
    expect(filterOf(calls)).toBe(`endpoint = "${escape(endpoint)}"`)
  })

  it('removeByEndpoint escapuje backslash i cudzysłów', async () => {
    const { calls } = installFetch(() => listBody())

    const result = await new PushSubscriptionsRepository(client()).removeByEndpoint(endpoint)

    expect(result.ok).toBe(true)
    expect(filterOf(calls)).toBe(`endpoint = "${escape(endpoint)}"`)
  })
})
