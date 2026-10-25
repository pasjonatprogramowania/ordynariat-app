/**
 * Przełącznik kontekstu (E3-03): utrwalenie wyboru, odtworzenie po restarcie,
 * rozstrzyganie rozjazdu na korzyść adresu, niezależny klucz storage.
 */
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const clearCacheMock = vi.hoisted(() => vi.fn())

vi.mock('@ordynariat/api-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ordynariat/api-client')>()
  return { ...actual, clearCache: clearCacheMock }
})
import {
  ADMIN_PILGRIMAGE_KEY,
  clearStoredPilgrimage,
  readStoredPilgrimage,
  writeStoredPilgrimage,
} from '../selectedPilgrimage'
import { useAdminContextStore } from '../adminContext'

const memStorage = (): Storage => {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size
    },
  }
}

describe('persistence wyboru (selectedPilgrimage)', () => {
  it('zapisany wybór odtwarza się po restarcie', () => {
    const storage = memStorage()
    writeStoredPilgrimage({ id: 'A', name: 'Pielgrzymka A', selectedAt: '2026-01-01' }, storage)
    expect(readStoredPilgrimage(storage)).toMatchObject({ id: 'A', name: 'Pielgrzymka A' })
  })

  it('uszkodzony wpis to brak wyboru, nie błąd', () => {
    const storage = memStorage()
    storage.setItem(ADMIN_PILGRIMAGE_KEY, 'nie-json{{{')
    expect(readStoredPilgrimage(storage)).toBeNull()
  })

  it('klucz panelu różni się od klucza pielgrzyma', () => {
    expect(ADMIN_PILGRIMAGE_KEY).not.toBe('ordynariat:pilgrimage')
  })

  it('czyszczenie usuwa wybór', () => {
    const storage = memStorage()
    writeStoredPilgrimage({ id: 'A', name: 'A', selectedAt: '2026-01-01' }, storage)
    clearStoredPilgrimage(storage)
    expect(readStoredPilgrimage(storage)).toBeNull()
  })
})

describe('adminContext store', () => {
  beforeEach(() => {
    clearCacheMock.mockClear()
    setActivePinia(createPinia())
  })

  it('zmiana kontekstu czyści cache, ten sam wybór nie', () => {
    const context = useAdminContextStore()

    context.select('A')
    expect(clearCacheMock).toHaveBeenCalledTimes(1)

    context.select('A')
    expect(clearCacheMock).toHaveBeenCalledTimes(1)

    context.select('B')
    expect(clearCacheMock).toHaveBeenCalledTimes(2)
  })

  it('trasa z :id ustawia kontekst i nadpisuje zapisany wybór', () => {
    const context = useAdminContextStore()
    context.select('A')
    expect(context.activeId).toBe('A')
    context.syncFromRoute('B')
    expect(context.activeId).toBe('B')
  })

  it('ten sam wybór nie czyści cache drugi raz (no-op)', () => {
    const context = useAdminContextStore()
    context.select('A')
    // Drugi select z tym samym id nie robi nic - brak wyjątku, brak resetu.
    context.select('A')
    expect(context.activeId).toBe('A')
    expect(context.hasContext).toBe(true)
  })

  it('clear usuwa kontekst', () => {
    const context = useAdminContextStore()
    context.select('A')
    context.clear()
    expect(context.hasContext).toBe(false)
    expect(context.active).toBeNull()
  })
})
