import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createUpdatePrompt,
  PWA_OFFLINE_READY_SEEN_KEY,
  PWA_SNOOZE_KEY,
  type PromptStorage,
  type UpdatePrompt,
} from '../composables/useUpdatePrompt'
import { PWA_NEED_REFRESH_EVENT, PWA_OFFLINE_READY_EVENT } from '@/pwa/registerServiceWorker'

const memoryStorage = (): PromptStorage & { entries: Map<string, string> } => {
  const entries = new Map<string, string>()
  return {
    entries,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      entries.set(key, value)
    },
  }
}

const DAY_MS = 24 * 60 * 60 * 1000

const start = (
  overrides: Parameters<typeof createUpdatePrompt>[0] = {},
): {
  prompt: UpdatePrompt
  storage: ReturnType<typeof memoryStorage>
  update: ReturnType<typeof vi.fn>
  checkForUpdate: ReturnType<typeof vi.fn>
} => {
  const storage = memoryStorage()
  const update = vi.fn(async () => undefined)
  const checkForUpdate = vi.fn(async () => undefined)
  const prompt = createUpdatePrompt({
    now: () => Date.now(),
    storage,
    update,
    checkForUpdate,
    confirmReload: () => true,
    ...overrides,
  })
  return { prompt, storage, update, checkForUpdate }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('useUpdatePrompt', () => {
  it('pokazuje pasek dopiero po zdarzeniu nowej wersji', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const { prompt } = start()

    expect(prompt.visible.value).toBe(false)
    window.dispatchEvent(new Event(PWA_NEED_REFRESH_EVENT))

    expect(prompt.needRefresh.value).toBe(true)
    expect(prompt.visible.value).toBe(true)
    prompt.dispose()
  })

  it('„Później” chowa pasek i zapisuje odroczenie na 24 h', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const { prompt, storage } = start()
    window.dispatchEvent(new Event(PWA_NEED_REFRESH_EVENT))

    prompt.dismiss()

    expect(prompt.visible.value).toBe(false)
    const saved = storage.getItem(PWA_SNOOZE_KEY)
    expect(saved).not.toBeNull()
    expect(JSON.parse(saved ?? '{}')).toEqual({ until: '2026-01-02T00:00:00.000Z' })
    prompt.dispose()
  })

  it('po 24 h pasek wraca, jeśli użytkownik nadal jest na starej wersji', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const { prompt } = start()
    window.dispatchEvent(new Event(PWA_NEED_REFRESH_EVENT))
    prompt.dismiss()

    await vi.advanceTimersByTimeAsync(DAY_MS)

    expect(prompt.visible.value).toBe(true)
    prompt.dispose()
  })

  it('update() wywołuje przeładowanie service workera dokładnie raz', async () => {
    const { prompt, update } = start()

    await prompt.update()

    expect(update).toHaveBeenCalledTimes(1)
    prompt.dispose()
  })

  it('przy niezapisanych zmianach pyta o potwierdzenie i nie odświeża po anulowaniu', async () => {
    const confirmReload = vi.fn(() => false)
    const { prompt, update } = start({ confirmReload })
    prompt.registerDirtyGuard(() => true)

    await prompt.update()

    expect(confirmReload).toHaveBeenCalledTimes(1)
    expect(update).not.toHaveBeenCalled()
    prompt.dispose()
  })

  it('checkForUpdate() nie przeładowuje strony', async () => {
    const { prompt, update, checkForUpdate } = start()

    await prompt.checkForUpdate()

    expect(checkForUpdate).toHaveBeenCalledTimes(1)
    expect(update).not.toHaveBeenCalled()
    prompt.dispose()
  })

  it('komunikat offline pokazuje się raz i nie wraca po zapamiętaniu', () => {
    const { prompt, storage } = start()

    window.dispatchEvent(new Event(PWA_OFFLINE_READY_EVENT))
    expect(prompt.offlineReady.value).toBe(true)

    prompt.dismissOfflineReady()
    expect(storage.getItem(PWA_OFFLINE_READY_SEEN_KEY)).toBe('1')

    window.dispatchEvent(new Event(PWA_OFFLINE_READY_EVENT))
    expect(prompt.offlineReady.value).toBe(false)
    prompt.dispose()
  })
})
