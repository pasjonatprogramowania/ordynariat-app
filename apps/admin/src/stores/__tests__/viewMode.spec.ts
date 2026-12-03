/**
 * Testy store'a trybu widoku panelu (issue #337 — S1):
 * odczyt, walidacja zod, fallback 'edit', zapis, synchronizacja między kartami,
 * odporność na wylogowanie, clearCache i brak localStorage.
 */
import { clearCache } from '@ordynariat/api-client'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAdminSessionStore } from '../adminSession'
import {
  ADMIN_VIEW_MODE_KEY,
  parseViewMode,
  readStoredViewMode,
  useAdminViewModeStore,
  writeStoredViewMode,
} from '../viewMode'

describe('useAdminViewModeStore (S1)', () => {
  const originalLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')

  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  afterEach(() => {
    if (originalLocalStorageDesc) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorageDesc)
    }
    vi.restoreAllMocks()
  })

  it('domyślnie zwraca edit, gdy brak wpisu w localStorage', () => {
    const store = useAdminViewModeStore()
    expect(store.mode).toBe('edit')
    expect(store.isEdit).toBe(true)
    expect(store.isPreview).toBe(false)
  })

  it('odczytuje zapisany tryb preview z localStorage', () => {
    localStorage.setItem(ADMIN_VIEW_MODE_KEY, 'preview')
    const store = useAdminViewModeStore()
    expect(store.mode).toBe('preview')
    expect(store.isPreview).toBe(true)
    expect(store.isEdit).toBe(false)
  })

  it.each(['EDIT', 'foo', '', 'null', '{"mode":"preview"}', 'admin', null, undefined])(
    'dla uszkodzonej lub obcej wartości %j bezpiecznie wraca do edit (I4)',
    (badValue) => {
      expect(parseViewMode(badValue)).toBe('edit')
      if (typeof badValue === 'string') {
        localStorage.setItem(ADMIN_VIEW_MODE_KEY, badValue)
        setActivePinia(createPinia())
        const store = useAdminViewModeStore()
        expect(store.mode).toBe('edit')
      }
    },
  )

  it('setMode, toggle i resetToEdit aktualizują stan i zapisują klucz w localStorage', () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
    const store = useAdminViewModeStore()

    store.setMode('preview')
    expect(store.mode).toBe('preview')
    expect(store.isPreview).toBe(true)
    expect(localStorage.getItem(ADMIN_VIEW_MODE_KEY)).toBe('preview')
    expect(setItemSpy).toHaveBeenCalledWith(ADMIN_VIEW_MODE_KEY, 'preview')

    store.toggle()
    expect(store.mode).toBe('edit')
    expect(localStorage.getItem(ADMIN_VIEW_MODE_KEY)).toBe('edit')

    store.toggle()
    expect(store.mode).toBe('preview')

    store.resetToEdit()
    expect(store.mode).toBe('edit')
    expect(localStorage.getItem(ADMIN_VIEW_MODE_KEY)).toBe('edit')
  })

  it('synchronizuje stan między kartami przez zdarzenie storage i odpina nasłuch po dispose', () => {
    const store = useAdminViewModeStore()
    const dispose = store.installStorageSync()

    window.dispatchEvent(new StorageEvent('storage', { key: 'other:key', newValue: 'preview' }))
    expect(store.mode).toBe('edit')

    window.dispatchEvent(new StorageEvent('storage', { key: ADMIN_VIEW_MODE_KEY, newValue: 'preview' }))
    expect(store.mode).toBe('preview')

    window.dispatchEvent(new StorageEvent('storage', { key: ADMIN_VIEW_MODE_KEY, newValue: 'uszkodzone' }))
    expect(store.mode).toBe('edit')

    dispose()
    window.dispatchEvent(new StorageEvent('storage', { key: ADMIN_VIEW_MODE_KEY, newValue: 'preview' }))
    expect(store.mode).toBe('edit')
  })

  it('przeżywa wylogowanie (session.logout) i czyszczenie cache admina (I5)', () => {
    localStorage.setItem('ordynariat:admin:token', 'token-organizatora')
    localStorage.setItem('ordynariat:admin:cache:v2:news:p1', '{"data":[],"updatedAt":1}')
    localStorage.setItem(ADMIN_VIEW_MODE_KEY, 'preview')

    const session = useAdminSessionStore()
    session.restore()
    session.logout()

    expect(localStorage.getItem('ordynariat:admin:token')).toBeNull()
    expect(localStorage.getItem('ordynariat:admin:cache:v2:news:p1')).toBeNull()
    expect(localStorage.getItem(ADMIN_VIEW_MODE_KEY)).toBe('preview')
  })

  it('clearCache dla admina i dla weba nie usuwa klucza ordynariat:admin:viewMode', () => {
    localStorage.setItem(ADMIN_VIEW_MODE_KEY, 'preview')
    localStorage.setItem('ordynariat:admin:cache:v2:songs:p1', '{"data":[]}')
    localStorage.setItem('ordynariat:web:cache:v2:songs:p1', '{"data":[]}')

    clearCache({ namespace: 'admin' })
    expect(localStorage.getItem(ADMIN_VIEW_MODE_KEY)).toBe('preview')

    clearCache()
    expect(localStorage.getItem(ADMIN_VIEW_MODE_KEY)).toBe('preview')
  })

  it('działa w pamięci bez wyjątku, gdy localStorage rzuca błąd (tryb prywatny / quota)', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError: storage blocked')
      },
    })

    expect(readStoredViewMode()).toBe('edit')
    expect(() => writeStoredViewMode('preview')).not.toThrow()

    setActivePinia(createPinia())
    const store = useAdminViewModeStore()
    expect(store.mode).toBe('edit')
    expect(() => store.setMode('preview')).not.toThrow()
    expect(store.mode).toBe('preview')
  })
})
