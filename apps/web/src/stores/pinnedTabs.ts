/**
 * Przypięte zakładki dolnego paska (issue #365).
 *
 * Zapis to tylko lista identyfikatorów w localStorage (klucz wersjonowany).
 * Dostępność liczy się na bieżąco z sesji, więc po wylogowaniu zakładki
 * znikają z paska, a po ponownym zalogowaniu wracają bez ponownego przypinania.
 */
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  DEFAULT_PINNED_TAB_IDS,
  availableTabs,
  barTabs,
  nextPinnedIds,
  parsePinnedIds,
  type NavAccessContext,
  type PinChange,
} from '@/app/navTabs'
import { useFeedbackStore } from '@/stores/feedback'
import { useSessionStore } from '@/stores/session'

const KEY = 'ordynariat:pinned-tabs:v1'

const read = (): string[] => {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const ids = parsePinnedIds(JSON.parse(raw))
      if (ids) return ids
    }
  } catch {
    /* uszkodzony zapis albo tryb prywatny - wracamy do domyślnych */
  }
  return [...DEFAULT_PINNED_TAB_IDS]
}

export const usePinnedTabsStore = defineStore('pinnedTabs', () => {
  const session = useSessionStore()
  const feedback = useFeedbackStore()
  const ctx = computed<NavAccessContext>(() => ({
    authenticated: session.isAuthenticated,
    feedbackEnabled: feedback.anonymousEnabled,
  }))

  const pinnedIds = ref<string[]>(read())
  const barTabsList = computed(() => barTabs(pinnedIds.value, ctx.value))
  const availableTabsList = computed(() => availableTabs(ctx.value))

  function persist(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(pinnedIds.value))
    } catch {
      /* tryb prywatny - wybór żyje do odświeżenia */
    }
  }

  /** Czy przełącznik da się kliknąć (limit 5, minimum 1, uprawnienia). */
  function canToggle(id: string): boolean {
    return nextPinnedIds(pinnedIds.value, id, ctx.value).ok
  }

  function togglePin(id: string): PinChange {
    const change = nextPinnedIds(pinnedIds.value, id, ctx.value)
    if (change.ok) {
      pinnedIds.value = change.ids
      persist()
    }
    return change
  }

  function reset(): void {
    pinnedIds.value = [...DEFAULT_PINNED_TAB_IDS]
    persist()
  }

  return {
    pinnedIds,
    barTabs: barTabsList,
    availableTabs: availableTabsList,
    canToggle,
    togglePin,
    reset,
  }
})
