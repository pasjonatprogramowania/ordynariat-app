/**
 * Jednorazowy komunikat „Aplikacja gotowa do pracy offline" (ADR-0005, ADR-0021).
 */
import { ref, type Ref } from 'vue'
import { PWA_OFFLINE_READY_EVENT } from '@/pwa/registerServiceWorker'

export const PWA_OFFLINE_READY_SEEN_KEY = 'ordynariat:pwa:offline-ready-seen'

export interface PromptStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface UpdatePromptDeps {
  storage?: PromptStorage
}

export interface UpdatePrompt {
  offlineReady: Ref<boolean>
  dismissOfflineReady(): void
  dispose(): void
}

const browserStorage = (): PromptStorage => ({
  getItem: (key) => {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  },
  setItem: (key, value) => {
    try {
      localStorage.setItem(key, value)
    } catch {
      /* tryb prywatny - stan tylko w pamięci */
    }
  },
})

export const createUpdatePrompt = (deps: UpdatePromptDeps = {}): UpdatePrompt => {
  const storage = deps.storage ?? browserStorage()
  const offlineReady = ref(false)

  const onOfflineReady = (): void => {
    try {
      if (storage.getItem(PWA_OFFLINE_READY_SEEN_KEY) === '1') return
    } catch {
      /* ignore */
    }
    offlineReady.value = true
  }

  if (typeof window !== 'undefined') {
    window.addEventListener(PWA_OFFLINE_READY_EVENT, onOfflineReady)
  }

  return {
    offlineReady,
    dismissOfflineReady() {
      offlineReady.value = false
      storage.setItem(PWA_OFFLINE_READY_SEEN_KEY, '1')
    },
    dispose() {
      if (typeof window !== 'undefined') {
        window.removeEventListener(PWA_OFFLINE_READY_EVENT, onOfflineReady)
      }
    },
  }
}

let singleton: UpdatePrompt | null = null

/** Wspólny stan komunikatu offline dla `App.vue`. */
export const useUpdatePrompt = (): UpdatePrompt => (singleton ??= createUpdatePrompt())

/** Tylko testy - zamyka wspólny stan między przypadkami. */
export const resetUpdatePromptForTests = (): void => {
  singleton?.dispose()
  singleton = null
}
