/**
 * Stan paska „Dostępna nowa wersja" (ADR-0005 § 5).
 *
 * Nowy service worker czeka, użytkownik decyduje. „Później" odkłada pasek
 * o 24 h, ale nie ukrywa go na stałe - po terminie pojawia się ponownie.
 * Przed przeładowaniem pytamy o niezapisane formularze (rejestracja zapisu).
 */
import { computed, ref, type ComputedRef, type Ref } from 'vue'
import {
  applyServiceWorkerUpdate,
  checkForServiceWorkerUpdate,
  PWA_NEED_REFRESH_EVENT,
  PWA_OFFLINE_READY_EVENT,
} from '@/pwa/registerServiceWorker'

export const PWA_SNOOZE_KEY = 'ordynariat:pwa:snooze'
export const PWA_OFFLINE_READY_SEEN_KEY = 'ordynariat:pwa:offline-ready-seen'
export const PWA_SNOOZE_MS = 24 * 60 * 60 * 1000

export interface PromptStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface UpdatePromptDeps {
  now?: () => number
  storage?: PromptStorage
  update?: () => Promise<void>
  checkForUpdate?: () => Promise<void>
  confirmReload?: (message: string) => boolean
  snoozeMs?: number
}

export interface UpdatePrompt {
  needRefresh: Ref<boolean>
  offlineReady: Ref<boolean>
  visible: ComputedRef<boolean>
  update(): Promise<void>
  dismiss(): void
  dismissOfflineReady(): void
  checkForUpdate(): Promise<void>
  registerDirtyGuard(guard: () => boolean): () => void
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
      /* tryb prywatny - snooze tylko w pamięci */
    }
  },
})

const readSnoozeUntil = (storage: PromptStorage, now: number): number => {
  try {
    const raw = storage.getItem(PWA_SNOOZE_KEY)
    if (!raw) return 0
    const parsed = JSON.parse(raw) as { until?: unknown }
    const until = typeof parsed.until === 'string' ? Date.parse(parsed.until) : Number.NaN
    return Number.isFinite(until) && until > now ? until : 0
  } catch {
    return 0
  }
}

export const createUpdatePrompt = (deps: UpdatePromptDeps = {}): UpdatePrompt => {
  const now = deps.now ?? Date.now
  const storage = deps.storage ?? browserStorage()
  const update = deps.update ?? applyServiceWorkerUpdate
  const checkForUpdate = deps.checkForUpdate ?? checkForServiceWorkerUpdate
  const confirmReload =
    deps.confirmReload ??
    ((message: string) => (typeof window === 'undefined' ? true : window.confirm(message)))
  const snoozeMs = deps.snoozeMs ?? PWA_SNOOZE_MS

  const needRefresh = ref(false)
  const offlineReady = ref(false)
  const snoozed = ref(readSnoozeUntil(storage, now()) > 0)
  const guards = new Set<() => boolean>()
  let wakeTimer: ReturnType<typeof setTimeout> | null = null
  let snoozeUntil = readSnoozeUntil(storage, now())

  const scheduleWake = (): void => {
    if (wakeTimer) clearTimeout(wakeTimer)
    wakeTimer = null
    if (snoozeUntil <= now()) return
    wakeTimer = setTimeout(() => {
      snoozed.value = false
      wakeTimer = null
    }, snoozeUntil - now())
  }
  scheduleWake()

  const visible = computed(() => needRefresh.value && !snoozed.value)

  const onNeedRefresh = (): void => {
    needRefresh.value = true
  }

  const onOfflineReady = (): void => {
    try {
      if (storage.getItem(PWA_OFFLINE_READY_SEEN_KEY) === '1') return
    } catch {
      /* ignore */
    }
    offlineReady.value = true
  }

  if (typeof window !== 'undefined') {
    window.addEventListener(PWA_NEED_REFRESH_EVENT, onNeedRefresh)
    window.addEventListener(PWA_OFFLINE_READY_EVENT, onOfflineReady)
  }

  return {
    needRefresh,
    offlineReady,
    visible,
    async update() {
      const dirty = [...guards].some((guard) => guard())
      if (dirty && !confirmReload('Masz niezapisane zmiany. Odświeżyć mimo to?')) return
      await update()
      needRefresh.value = false
    },
    dismiss() {
      snoozeUntil = now() + snoozeMs
      snoozed.value = true
      storage.setItem(PWA_SNOOZE_KEY, JSON.stringify({ until: new Date(snoozeUntil).toISOString() }))
      scheduleWake()
    },
    dismissOfflineReady() {
      offlineReady.value = false
      storage.setItem(PWA_OFFLINE_READY_SEEN_KEY, '1')
    },
    checkForUpdate,
    registerDirtyGuard(guard) {
      guards.add(guard)
      return () => guards.delete(guard)
    },
    dispose() {
      if (wakeTimer) clearTimeout(wakeTimer)
      wakeTimer = null
      if (typeof window !== 'undefined') {
        window.removeEventListener(PWA_NEED_REFRESH_EVENT, onNeedRefresh)
        window.removeEventListener(PWA_OFFLINE_READY_EVENT, onOfflineReady)
      }
    },
  }
}

let singleton: UpdatePrompt | null = null

/** Wspólny stan paska dla całej aplikacji (App.vue i ekran ustawień). */
export const useUpdatePrompt = (): UpdatePrompt => (singleton ??= createUpdatePrompt())

/** Tylko testy - zamyka wspólny stan między przypadkami. */
export const resetUpdatePromptForTests = (): void => {
  singleton?.dispose()
  singleton = null
}
