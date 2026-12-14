import { describe, expect, it } from 'vitest'
import {
  createUpdatePrompt,
  PWA_OFFLINE_READY_SEEN_KEY,
  type PromptStorage,
} from '../composables/useUpdatePrompt'
import { PWA_OFFLINE_READY_EVENT } from '@/pwa/registerServiceWorker'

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

describe('useUpdatePrompt', () => {
  it('komunikat offline pokazuje się raz i nie wraca po zapamiętaniu', () => {
    const storage = memoryStorage()
    const prompt = createUpdatePrompt({ storage })

    window.dispatchEvent(new Event(PWA_OFFLINE_READY_EVENT))
    expect(prompt.offlineReady.value).toBe(true)

    prompt.dismissOfflineReady()
    expect(storage.getItem(PWA_OFFLINE_READY_SEEN_KEY)).toBe('1')

    window.dispatchEvent(new Event(PWA_OFFLINE_READY_EVENT))
    expect(prompt.offlineReady.value).toBe(false)
    prompt.dispose()
  })
})
