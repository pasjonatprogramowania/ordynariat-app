import { afterEach, describe, expect, it, vi } from 'vitest'
import { requestPersistentStorage } from '../storagePersistence'

afterEach(() => vi.unstubAllGlobals())

describe('requestPersistentStorage', () => {
  it('prosi o trwały magazyn, gdy jeszcze go nie ma', async () => {
    const persisted = vi.fn().mockResolvedValue(false)
    const persist = vi.fn().mockResolvedValue(true)
    vi.stubGlobal('navigator', { storage: { persisted, persist } })

    expect(await requestPersistentStorage()).toBe(true)
    expect(persist).toHaveBeenCalledTimes(1)
  })

  it('nie prosi ponownie, gdy magazyn jest już trwały', async () => {
    const persist = vi.fn().mockResolvedValue(true)
    vi.stubGlobal('navigator', { storage: { persisted: vi.fn().mockResolvedValue(true), persist } })

    expect(await requestPersistentStorage()).toBe(true)
    expect(persist).not.toHaveBeenCalled()
  })

  it('brak wsparcia nie rzuca błędu', async () => {
    vi.stubGlobal('navigator', {})

    expect(await requestPersistentStorage()).toBe(false)
  })
})
