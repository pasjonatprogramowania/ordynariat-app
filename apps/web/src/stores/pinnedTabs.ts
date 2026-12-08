/**
 * Przypięte zakładki dolnego paska (issue #365).
 *
 * Gość i zalogowany mają osobne listy w localStorage (wersjonowane klucze), więc
 * przypięcia gościa nie zajmują miejsc konta. Pasek liczy się z sesji na bieżąco:
 * po wylogowaniu zakładki konta znikają, a po zalogowaniu wracają bez ponownego przypinania.
 */
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  DEFAULT_PINNED_TAB_IDS,
  availableTabs,
  barTabs,
  effectivePinnedIds,
  nextPinnedIds,
  parsePinnedIds,
  pinScope,
  type NavAccessContext,
  type PinChange,
  type PinScope,
} from '@/app/navTabs'
import { useFeedbackStore } from '@/stores/feedback'
import { useSessionStore } from '@/stores/session'

const KEYS: Record<PinScope, string> = {
  member: 'ordynariat:pinned-tabs:v1',
  guest: 'ordynariat:pinned-tabs:guest:v1',
}

/** Zapis danego zakresu albo domyślne przypięcia, gdy zapisu brak lub jest uszkodzony. */
const read = (scope: PinScope): string[] => {
  try {
    const raw = localStorage.getItem(KEYS[scope])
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
  const scope = computed<PinScope>(() => pinScope(ctx.value))

  const stored = ref<Record<PinScope, string[]>>({ member: read('member'), guest: read('guest') })
  /** Przypięcia widoczne w tej sesji - na nich liczą się limit i minimum. */
  const pinnedIds = computed(() => effectivePinnedIds(stored.value[scope.value], ctx.value))
  const barTabsList = computed(() => barTabs(pinnedIds.value, ctx.value))
  const availableTabsList = computed(() => availableTabs(ctx.value))

  /** Zapisuje listę bieżącego zakresu; tryb prywatny zostawia wybór do odświeżenia. */
  function persist(): void {
    try {
      localStorage.setItem(KEYS[scope.value], JSON.stringify(stored.value[scope.value]))
    } catch {
      /* tryb prywatny - wybór żyje do odświeżenia */
    }
  }

  /** Czy przełącznik da się kliknąć (limit 5, minimum 1, uprawnienia). */
  function canToggle(id: string): boolean {
    return nextPinnedIds(pinnedIds.value, id, ctx.value).ok
  }

  /**
   * Przełącza przypięcie; zapisuje tylko zmianę dozwoloną przez limit i minimum.
   * Świadomy kompromis: zapis to lista widoczna w sesji, więc zakładka chwilowo
   * niedostępna (np. opinia anonimowa przed `loadSettings()` lub offline) wypada
   * z zapisu i zwalnia miejsce w limicie 5.
   */
  function togglePin(id: string): PinChange {
    const change = nextPinnedIds(pinnedIds.value, id, ctx.value)
    if (change.ok) {
      stored.value[scope.value] = change.ids
      persist()
    }
    return change
  }

  /** Przywraca domyślne przypięcia dla bieżącego zakresu i zapisuje je. */
  function reset(): void {
    stored.value[scope.value] = [...DEFAULT_PINNED_TAB_IDS]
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
