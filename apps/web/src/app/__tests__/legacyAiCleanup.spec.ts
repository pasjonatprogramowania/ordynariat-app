/**
 * ADR-0105 (#583): po usunięciu tłumacza, asystenta i modeli mszy w przeglądarce
 * urządzenie nie może trzymać ich danych (klucz OpenRouter, historia, setki MB modeli).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LEGACY_AI_CACHES,
  LEGACY_AI_DATABASES,
  LEGACY_AI_STORAGE_KEYS,
  clearLegacyAiData,
} from '../legacyAiCleanup'

describe('clearLegacyAiData', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('usuwa klucze localStorage, bazy IndexedDB i cache modeli', async () => {
    for (const key of LEGACY_AI_STORAGE_KEYS) localStorage.setItem(key, 'x')
    localStorage.setItem('ordynariat:inne', 'zostaje')
    const deleteDatabase = vi.fn()
    const deleteCache = vi.fn().mockResolvedValue(true)

    await clearLegacyAiData({
      storage: localStorage,
      indexedDB: { deleteDatabase },
      caches: { delete: deleteCache },
    })

    for (const key of LEGACY_AI_STORAGE_KEYS) expect(localStorage.getItem(key)).toBeNull()
    expect(localStorage.getItem('ordynariat:inne')).toBe('zostaje')
    expect(LEGACY_AI_STORAGE_KEYS).toContain('ordynariat:assistant:settings-v1')
    expect(deleteDatabase.mock.calls.map(([name]) => name)).toEqual([...LEGACY_AI_DATABASES])
    expect(deleteCache.mock.calls.map(([name]) => name)).toEqual([...LEGACY_AI_CACHES])
    expect(LEGACY_AI_CACHES).toContain('transformers-cache')
  })

  it('brak IndexedDB i Cache Storage (stara przeglądarka) nie przerywa czyszczenia', async () => {
    localStorage.setItem('ordynariat:assistant:settings-v1', 'x')
    await expect(clearLegacyAiData({ storage: localStorage })).resolves.toBeUndefined()
    expect(localStorage.getItem('ordynariat:assistant:settings-v1')).toBeNull()
  })

  it('błąd usuwania cache nie wycieka do aplikacji', async () => {
    const caches = { delete: vi.fn().mockRejectedValue(new Error('quota')) }
    await expect(clearLegacyAiData({ storage: localStorage, caches })).resolves.toBeUndefined()
  })
})
