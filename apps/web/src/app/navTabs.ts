/**
 * Rejestr zakładek menu - jedno źródło prawdy dla szuflady, dolnego paska
 * i sekcji „Dolny pasek" w Ustawieniach (issue #365).
 *
 * Moduł jest czysty (bez Vue i Pinii), więc limity i uprawnienia testują się
 * bez routera. Kolejność w tablicy to kolejność menu i szuflady. Kolejność paska
 * to kolejność zapisu przypięć, którą użytkownik zmienia w Ustawieniach (ADR-0075).
 */

export type TabAccess = 'public' | 'auth' | 'feedback'
export type TabSection = 'general' | 'pilgrimage'

export interface NavTab {
  /** Nazwa trasy Vue Router; ten sam identyfikator trafia do localStorage. */
  id: string
  /** Klucz i18n tytułu (`titleKey`, jak w meta tras) - skaner T-13 liczy go jako użyty. */
  titleKey: string
  icon: string
  /** Kto widzi zakładkę na pasku i w ustawieniach. */
  access: TabAccess
  section: TabSection
  /** data-testid w szufladzie - zostawiony ze starego menu dla testów E2E. */
  testId: string
  /** Dodatkowe trasy, które podświetlają tę zakładkę na pasku. */
  activeRoutes?: readonly string[]
}

export interface NavAccessContext {
  authenticated: boolean
  feedbackEnabled: boolean
  /**
   * Funkcje wyłączone dla grupy użytkownika (ADR-0093). Lista jest już zwalidowana
   * rejestrem APP_FEATURE_IDS w store, więc zakładek rdzeniowych tu nie ma. Brak = wszystko włączone.
   */
  disabledFeatures?: readonly string[]
}

/**
 * Limit przypięć (ADR-0075). Przy minimum 64 px na zakładkę pięć mieści się w 360 px bez
 * przewijania; sześć i siedem przewijają pasek poziomo, gdy nie mieszczą się w szerokości
 * (sześć przewija się poniżej 383 px, siedem poniżej 447 px; Quasar przewija przy przekroczeniu o więcej niż 1 px).
 */
export const PINNED_TABS_MAX = 7
export const PINNED_TABS_MIN = 1
export const DEFAULT_PINNED_TAB_IDS: readonly string[] = ['plan', 'modlitwy', 'spiewnik', 'mapa', 'chat']

export const NAV_TABS: readonly NavTab[] = [
  {
    id: 'zapis',
    titleKey: 'nav.signup',
    icon: 'mdi-account-outline',
    access: 'public',
    section: 'general',
    testId: 'nav-signup',
  },
  {
    id: 'moje-konto',
    titleKey: 'nav.profile',
    icon: 'mdi-account-circle',
    access: 'auth',
    section: 'general',
    testId: 'nav-moje-konto',
  },
  {
    id: 'aktualnosci',
    titleKey: 'nav.news',
    icon: 'mdi-bullhorn',
    access: 'auth',
    section: 'general',
    testId: 'nav-aktualnosci',
  },
  {
    id: 'dokumenty',
    titleKey: 'nav.documents',
    icon: 'mdi-file-document-outline',
    access: 'auth',
    section: 'general',
    testId: 'nav-dokumenty',
  },
  {
    id: 'nagrania',
    titleKey: 'nav.recordings',
    icon: 'mdi-headphones',
    access: 'auth',
    section: 'general',
    testId: 'nav-recordings',
  },
  {
    id: 'dysk',
    titleKey: 'nav.drive',
    icon: 'mdi-folder-open-outline',
    access: 'auth',
    section: 'general',
    testId: 'nav-drive',
  },
  {
    id: 'tlumacz',
    titleKey: 'nav.translator',
    icon: 'mdi-translate',
    access: 'public',
    section: 'general',
    testId: 'nav-translator',
  },
  {
    id: 'msza',
    titleKey: 'nav.liveMass',
    icon: 'mdi-church',
    access: 'public',
    section: 'general',
    testId: 'nav-live-mass',
  },
  {
    id: 'asystent',
    titleKey: 'nav.assistant',
    icon: 'mdi-robot-outline',
    access: 'auth',
    section: 'general',
    testId: 'nav-assistant',
  },
  {
    id: 'opinia-anonimowa',
    titleKey: 'nav.feedback',
    icon: 'mdi-forum-outline',
    access: 'feedback',
    section: 'general',
    testId: 'nav-opinia-anonimowa',
  },
  {
    id: 'kontakt',
    titleKey: 'nav.contact',
    icon: 'mdi-lifebuoy',
    access: 'auth',
    section: 'general',
    testId: 'nav-kontakt',
  },
  {
    id: 'plan',
    titleKey: 'nav.plan',
    icon: 'mdi-calendar-month',
    access: 'auth',
    section: 'pilgrimage',
    testId: 'nav-plan',
    activeRoutes: ['plan-event'],
  },
  {
    id: 'modlitwy',
    titleKey: 'nav.prayers',
    icon: 'mdi-book-open-variant',
    access: 'public',
    section: 'pilgrimage',
    testId: 'nav-prayers',
    activeRoutes: ['modlitwa'],
  },
  {
    id: 'spiewnik',
    titleKey: 'nav.songbook',
    icon: 'mdi-music-note',
    access: 'public',
    section: 'pilgrimage',
    testId: 'nav-songbook',
    activeRoutes: ['utwor'],
  },
  {
    id: 'mapa',
    titleKey: 'nav.map',
    icon: 'mdi-map-outline',
    access: 'auth',
    section: 'pilgrimage',
    testId: 'nav-map',
    activeRoutes: ['mapa-punkty'],
  },
  {
    id: 'chat',
    titleKey: 'nav.chat',
    icon: 'mdi-chat-outline',
    access: 'auth',
    section: 'pilgrimage',
    testId: 'nav-chat',
    activeRoutes: ['chat-room'],
  },
]

const isDisabledForGroup = (tab: NavTab, ctx: NavAccessContext): boolean =>
  ctx.disabledFeatures?.includes(tab.id) === true

/** Zakładka dostępna dla bieżącej sesji (uprawnienia, nie tylko widoczność). */
export const isTabAvailable = (tab: NavTab, ctx: NavAccessContext): boolean => {
  if (isDisabledForGroup(tab, ctx)) return false
  if (tab.access === 'public') return true
  if (tab.access === 'auth') return ctx.authenticated
  return ctx.authenticated && ctx.feedbackEnabled
}

/**
 * Szuflada zostaje bez zmian: gość widzi pozycje wymagające logowania (prowadzą
 * do ekranu logowania). Wyjątek to opinia anonimowa, pokazywana tylko przy włączonej funkcji.
 * Ukrycie w szufladzie (ADR-0074) zmienia tylko listę w menu: dostęp i trasa zostają.
 */
export const isMenuTabVisible = (
  tab: NavTab,
  ctx: NavAccessContext,
  hidden: readonly string[] = [],
): boolean =>
  !isDisabledForGroup(tab, ctx) &&
  (tab.access !== 'feedback' || isTabAvailable(tab, ctx)) &&
  !hidden.includes(tab.id)

/** Zakładka, do której należy trasa (id albo trasa podrzędna z `activeRoutes`); `null` poza rejestrem. */
export const tabIdForRoute = (name: unknown): string | null => {
  if (typeof name !== 'string') return null
  return NAV_TABS.find((tab) => tab.id === name || tab.activeRoutes?.includes(name))?.id ?? null
}

export const availableTabs = (ctx: NavAccessContext): NavTab[] =>
  NAV_TABS.filter((tab) => isTabAvailable(tab, ctx))

/** Pasek: przypięte i dostępne, w kolejności zapisu (ADR-0075). */
export const barTabs = (pinnedIds: readonly string[], ctx: NavAccessContext): NavTab[] =>
  [...new Set(pinnedIds)]
    .map((id) => NAV_TABS.find((tab) => tab.id === id))
    .filter((tab): tab is NavTab => tab !== undefined && isTabAvailable(tab, ctx))

/**
 * Przesuwa przypięcie z pozycji `from` na `to` (ADR-0075). Zwraca nową tablicę.
 * Pozycja poza zakresem albo ta sama pozycja nie zmienia kolejności.
 */
export const moveTab = (ids: readonly string[], from: number, to: number): string[] => {
  const next = [...ids]
  const inRange = (index: number): boolean => Number.isInteger(index) && index >= 0 && index < ids.length
  if (from === to || !inRange(from) || !inRange(to)) return next
  const [moved] = next.splice(from, 1)
  if (moved !== undefined) next.splice(to, 0, moved)
  return next
}

/**
 * Osobny zapis dla gościa i zalogowanego: przypięcia gościa nie zajmują miejsc konta
 * (limit 7 działa na każdej liście z osobna).
 */
export type PinScope = 'member' | 'guest'
export const pinScope = (ctx: NavAccessContext): PinScope => (ctx.authenticated ? 'member' : 'guest')

/**
 * Lista przypięć widoczna w sesji: tylko dostępne zakładki, w kolejności zapisu (ADR-0075).
 * Gdy żadna nie jest dostępna, wraca do domyślnych dostępnych w tej sesji - pasek nie jest pusty.
 */
export const effectivePinnedIds = (stored: readonly string[], ctx: NavAccessContext): string[] => {
  const visible = barTabs(stored, ctx).map((tab) => tab.id)
  return visible.length > 0 ? visible : barTabs(DEFAULT_PINNED_TAB_IDS, ctx).map((tab) => tab.id)
}

/**
 * Odczyt zapisu z localStorage. Nieznane identyfikatory (zakładka usunięta
 * w nowszej wersji) są pomijane. `null` znaczy: brak użytecznego zapisu - użyj domyślnych.
 */
export const parsePinnedIds = (raw: unknown): string[] | null => {
  if (!Array.isArray(raw)) return null
  const known = new Set(NAV_TABS.map((tab) => tab.id))
  const ids = [...new Set(raw.filter((v): v is string => typeof v === 'string' && known.has(v)))]
  return ids.length > 0 ? ids.slice(0, PINNED_TABS_MAX) : null
}

export type PinChange = { ok: true; ids: string[] } | { ok: false; reason: 'max' | 'min' | 'unavailable' }

/**
 * Przełącza przypięcie. `current` to lista widoczna w sesji (`effectivePinnedIds`),
 * więc limit i minimum liczą dokładnie to, co użytkownik widzi na pasku.
 */
export const nextPinnedIds = (current: readonly string[], id: string, ctx: NavAccessContext): PinChange => {
  const tab = NAV_TABS.find((t) => t.id === id)
  if (!tab || !isTabAvailable(tab, ctx)) return { ok: false, reason: 'unavailable' }

  if (current.includes(id)) {
    if (current.length <= PINNED_TABS_MIN) return { ok: false, reason: 'min' }
    return { ok: true, ids: current.filter((x) => x !== id) }
  }
  if (current.length >= PINNED_TABS_MAX) return { ok: false, reason: 'max' }
  return { ok: true, ids: [...current, id] }
}

/**
 * Menu szuflady (ADR-0074, issue #436): kolejność całego rejestru i ukryte pozycje.
 * `order` to pełna permutacja rejestru; zakładki niedostępne w sesji zachowują swoje miejsca.
 */
export interface MenuPrefs {
  order: string[]
  hidden: string[]
}

export interface MenuSection {
  key: TabSection
  tabs: NavTab[]
}

export type MenuChange = { ok: true; prefs: MenuPrefs } | { ok: false; reason: 'last' | 'unavailable' }

export const DEFAULT_MENU_ORDER: readonly string[] = NAV_TABS.map((tab) => tab.id)

const SECTIONS: readonly TabSection[] = ['general', 'pilgrimage']

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Nieznane identyfikatory pomijane, duplikaty usuwane, brakujące dopisywane w kolejności rejestru. */
const normalizeOrder = (raw: unknown): string[] => {
  const known = new Set(DEFAULT_MENU_ORDER)
  const seen = Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string' && known.has(v)) : []
  const unique = [...new Set(seen)]
  return [...unique, ...DEFAULT_MENU_ORDER.filter((id) => !unique.includes(id))]
}

/** Odczyt zapisu menu. `null`, gdy wartość nie jest obiektem - wtedy obowiązują domyślne. */
export const parseMenuPrefs = (raw: unknown): MenuPrefs | null => {
  if (!isRecord(raw)) return null
  const known = new Set(DEFAULT_MENU_ORDER)
  const hidden = Array.isArray(raw.hidden)
    ? [...new Set(raw.hidden.filter((v): v is string => typeof v === 'string' && known.has(v)))]
    : []
  return { order: normalizeOrder(raw.order), hidden }
}

/** Pozycje menu dla sesji (także ukryte), w kolejności `order`, z podziałem na sekcje. */
export const menuSections = (order: readonly string[], ctx: NavAccessContext): MenuSection[] => {
  const tabs = order
    .map((id) => NAV_TABS.find((tab) => tab.id === id))
    .filter((tab): tab is NavTab => tab !== undefined && isMenuTabVisible(tab, ctx))
  return SECTIONS.map((key) => ({ key, tabs: tabs.filter((tab) => tab.section === key) }))
}

/** Ukrycia obowiązujące w sesji: gdy ukryto wszystko (uszkodzony zapis), wracają puste - szuflada nie znika. */
export const effectiveHidden = (prefs: MenuPrefs, ctx: NavAccessContext): string[] => {
  const candidates = menuSections(prefs.order, ctx).flatMap((section) => section.tabs.map((tab) => tab.id))
  if (candidates.every((id) => prefs.hidden.includes(id))) return []
  return prefs.hidden.filter((id) => candidates.includes(id))
}

/** Szuflada: sekcje z pozycjami widocznymi po ukryciach obowiązujących w sesji. */
export const drawerSections = (prefs: MenuPrefs, ctx: NavAccessContext): MenuSection[] => {
  const hidden = effectiveHidden(prefs, ctx)
  return menuSections(prefs.order, ctx).map((section) => ({
    key: section.key,
    tabs: section.tabs.filter((tab) => !hidden.includes(tab.id)),
  }))
}

/**
 * Ukrycie albo pokazanie pozycji. Ostatnia widoczna pozycja w sesji nie może zostać ukryta,
 * a pozycja spoza sesji (np. opinia bez włączonej funkcji) nie podlega zmianie.
 */
export const setHiddenChange = (
  prefs: MenuPrefs,
  id: string,
  hidden: boolean,
  ctx: NavAccessContext,
): MenuChange => {
  const candidates = menuSections(prefs.order, ctx).flatMap((section) => section.tabs.map((tab) => tab.id))
  if (!candidates.includes(id)) return { ok: false, reason: 'unavailable' }
  // Regułę liczymy od ukryć, które UI realnie pokazuje (effectiveHidden), a nie od surowego zapisu.
  // Ukrycia pozycji spoza sesji zostają w zapisie, żeby wróciły po ponownym włączeniu funkcji.
  const hiddenNow = effectiveHidden(prefs, ctx)
  const keptElsewhere = prefs.hidden.filter((x) => !candidates.includes(x))
  const nextHidden = hidden ? [...new Set([...hiddenNow, id])] : hiddenNow.filter((x) => x !== id)
  if (hidden && candidates.every((c) => nextHidden.includes(c))) return { ok: false, reason: 'last' }
  return { ok: true, prefs: { order: prefs.order, hidden: [...keptElsewhere, ...nextHidden] } }
}

/**
 * Przesuwa `id` na pozycję `toIndex` wśród `visible` (kolejność sekcji, ta sama co w `order`).
 * Zakładki spoza `visible` zachowują swoje miejsca w `order`, więc sekcje nie mieszają się.
 */
export const reorderVisible = (
  order: readonly string[],
  visible: readonly string[],
  id: string,
  toIndex: number,
): string[] => {
  if (!visible.includes(id)) return [...order]
  const next = visible.filter((x) => x !== id)
  next.splice(Math.min(Math.max(toIndex, 0), next.length), 0, id)
  const slots = order.flatMap((x, i) => (visible.includes(x) ? [i] : []))
  const result = [...order]
  slots.forEach((slot, k) => {
    const moved = next[k]
    if (moved !== undefined) result[slot] = moved
  })
  return result
}
