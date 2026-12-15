/**
 * Menu szuflady: kolejność i ukrywanie zakładek (ADR-0074, issue #436).
 *
 * Zapis jest osobny dla gościa i zalogowanego, tak jak przypięcia na pasku (#389).
 * Ukrycie dotyczy tylko szuflady: pasek i trasy zostają bez zmian (`pinnedTabs`).
 */
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  DEFAULT_MENU_ORDER,
  drawerSections,
  effectiveHidden,
  menuSections,
  parseMenuPrefs,
  pinScope,
  reorderVisible,
  setHiddenChange,
  type MenuChange,
  type MenuPrefs,
  type NavAccessContext,
  type PinScope,
  type TabSection,
} from '@/app/navTabs'
import { useFeedbackStore } from '@/stores/feedback'
import { useGroupFeaturesStore } from '@/stores/groupFeatures'
import { useSessionStore } from '@/stores/session'

const KEYS: Record<PinScope, string> = {
  member: 'ordynariat:menu-tabs:v1',
  guest: 'ordynariat:menu-tabs:guest:v1',
}

const defaults = (): MenuPrefs => ({ order: [...DEFAULT_MENU_ORDER], hidden: [] })

/** Zapis danego zakresu albo domyślne menu, gdy zapisu brak lub jest uszkodzony. */
const read = (scope: PinScope): MenuPrefs => {
  try {
    const raw = localStorage.getItem(KEYS[scope])
    if (raw) {
      const prefs = parseMenuPrefs(JSON.parse(raw))
      if (prefs) return prefs
    }
  } catch {
    /* uszkodzony zapis albo tryb prywatny - wracamy do domyślnych */
  }
  return defaults()
}

export const useMenuTabsStore = defineStore('menuTabs', () => {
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

  const stored = ref<Record<PinScope, MenuPrefs>>({ member: read('member'), guest: read('guest') })
  const prefs = computed<MenuPrefs>(() => stored.value[scope.value])
  const hiddenNow = computed(() => effectiveHidden(prefs.value, ctx.value))

  /** Szuflada: tylko pozycje widoczne w sesji, w kolejności użytkownika. */
  const drawerSectionsList = computed(() => drawerSections(prefs.value, ctx.value))
  /** Ustawienia: wszystkie pozycje dostępne w sesji, także ukryte (żeby dało się je pokazać). */
  const settingsSectionsList = computed(() => menuSections(prefs.value.order, ctx.value))
  const visibleCount = computed(() => drawerSectionsList.value.reduce((sum, s) => sum + s.tabs.length, 0))

  /** Zapisuje menu bieżącego zakresu; tryb prywatny zostawia wybór do odświeżenia. */
  function persist(): void {
    try {
      localStorage.setItem(KEYS[scope.value], JSON.stringify(stored.value[scope.value]))
    } catch {
      /* tryb prywatny - wybór żyje do odświeżenia */
    }
  }

  function isHidden(id: string): boolean {
    return hiddenNow.value.includes(id)
  }

  /** Czy przełącznik da się wyłączyć (nie zostanie zero widocznych pozycji). */
  function canHide(id: string): boolean {
    return setHiddenChange(prefs.value, id, true, ctx.value).ok
  }

  /** Ukrywa lub pokazuje pozycję w szufladzie; zapisuje tylko zmianę dozwoloną przez reguły. */
  function setHidden(id: string, hidden: boolean): { ok: true } | Extract<MenuChange, { ok: false }> {
    const change = setHiddenChange(prefs.value, id, hidden, ctx.value)
    if (!change.ok) return change
    stored.value[scope.value] = change.prefs
    persist()
    return { ok: true }
  }

  /** Przesuwa pozycję w obrębie jej sekcji (ogólne / pielgrzymka); sekcje się nie mieszają. */
  function moveTo(section: TabSection, id: string, toIndex: number): void {
    const visible = settingsSectionsList.value.find((s) => s.key === section)?.tabs.map((t) => t.id) ?? []
    stored.value[scope.value] = {
      ...prefs.value,
      order: reorderVisible(prefs.value.order, visible, id, toIndex),
    }
    persist()
  }

  /** Przywraca domyślną kolejność i brak ukryć dla bieżącego zakresu. */
  function reset(): void {
    stored.value[scope.value] = defaults()
    persist()
  }

  return {
    drawerSections: drawerSectionsList,
    settingsSections: settingsSectionsList,
    visibleCount,
    isHidden,
    canHide,
    setHidden,
    moveTo,
    reset,
  }
})
