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
  moveTab as moveTabIds,
  nextPinnedIds,
  parsePinnedIds,
  pinScope,
  type NavAccessContext,
  type PinChange,
  type PinScope,
} from '@/app/navTabs'
import { useFeedbackStore } from '@/stores/feedback'
import { useGroupFeaturesStore } from '@/stores/groupFeatures'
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
  const groupFeatures = useGroupFeaturesStore()
  const ctx = computed<NavAccessContext>(() => ({
    authenticated: session.isAuthenticated,
    feedbackEnabled: feedback.anonymousEnabled,
    // ADR-0093: funkcje wyłączone dla grupy znikają z paska, szuflady i ustawień.
    disabledFeatures: session.isAuthenticated ? groupFeatures.disabled : [],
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

  /** Czy przełącznik da się kliknąć (limit 7, minimum 1, uprawnienia). */
  function canToggle(id: string): boolean {
    return nextPinnedIds(pinnedIds.value, id, ctx.value).ok
  }

  /**
   * Przełącza przypięcie; zapisuje tylko zmianę dozwoloną przez limit i minimum.
   * Świadomy kompromis: zapis to lista widoczna w sesji, więc zakładka chwilowo
   * niedostępna (np. opinia anonimowa przed `loadSettings()` lub offline) wypada
   * z zapisu i zwalnia miejsce w limicie 7.
   */
  function togglePin(id: string): PinChange {
    const change = nextPinnedIds(pinnedIds.value, id, ctx.value)
    if (change.ok) {
      stored.value[scope.value] = change.ids
      persist()
    }
    return change
  }

  /**
   * Przesuwa przypięcie na pasku (ADR-0075) i zapisuje nową kolejność. Zwraca `false`,
   * gdy nic się nie zmieniło. Zapis to lista widoczna w sesji, jak przy `togglePin`.
   */
  function moveTab(from: number, to: number): boolean {
    const current = pinnedIds.value
    const next = moveTabIds(current, from, to)
    if (next.every((id, index) => id === current[index])) return false
    stored.value[scope.value] = next
    persist()
    return true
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
    moveTab,
    reset,
  }
})
