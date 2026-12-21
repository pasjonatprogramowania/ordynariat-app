import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MENU_ORDER,
  NAV_TABS,
  drawerSections,
  effectiveHidden,
  isMenuTabVisible,
  isTabAvailable,
  menuSections,
  parseMenuPrefs,
  reorderVisible,
  setHiddenChange,
  type MenuPrefs,
  type NavAccessContext,
  type NavTab,
} from '../navTabs'

const guest: NavAccessContext = { authenticated: false, feedbackEnabled: false }
const member: NavAccessContext = { authenticated: true, feedbackEnabled: false }
const memberWithFeedback: NavAccessContext = { authenticated: true, feedbackEnabled: true }

const prefs = (over: Partial<MenuPrefs> = {}): MenuPrefs => ({
  order: [...DEFAULT_MENU_ORDER],
  hidden: [],
  ...over,
})

const tab = (id: string): NavTab => {
  const found = NAV_TABS.find((t) => t.id === id)
  if (!found) throw new Error(`brak zakładki ${id}`)
  return found
}

const sectionIds = (sections: ReturnType<typeof menuSections>, key: 'general' | 'pilgrimage'): string[] =>
  sections.find((s) => s.key === key)?.tabs.map((t) => t.id) ?? []

/** Wszystkie pozycje, które szuflada może pokazać w sesji (bez ukryć). */
const candidateIds = (ctx: NavAccessContext): string[] =>
  menuSections(DEFAULT_MENU_ORDER, ctx).flatMap((s) => s.tabs.map((t) => t.id))

describe('menu szuflady - ukrywanie (ADR-0074)', () => {
  it('ukryta zakładka nie wchodzi do sekcji, ale jej trasa i dostęp zostają', () => {
    expect(isMenuTabVisible(tab('plan'), member, ['plan'])).toBe(false)
    expect(isTabAvailable(tab('plan'), member)).toBe(true)
    expect(sectionIds(drawerSections(prefs({ hidden: ['plan'] }), member), 'pilgrimage')).not.toContain(
      'plan',
    )
  })

  it('bez preferencji widoczność nie zmienia się (gość widzi pozycje logowania, nie widzi opinii bez funkcji)', () => {
    expect(isMenuTabVisible(tab('plan'), guest)).toBe(true)
    expect(isMenuTabVisible(tab('opinia-anonimowa'), guest)).toBe(false)
    expect(isMenuTabVisible(tab('opinia-anonimowa'), memberWithFeedback)).toBe(true)
  })

  it('pozycje spoza rejestru (Ustawienia, Zainstaluj, Wyloguj, Zaloguj) nie da się ukryć', () => {
    const ids = NAV_TABS.map((t) => t.id)
    for (const fixed of ['ustawienia', 'zainstaluj', 'wyloguj', 'logowanie']) {
      expect(ids).not.toContain(fixed)
    }
  })

  it('odrzuca ukrycie ostatniej widocznej zakładki w sesji', () => {
    let current = prefs()
    for (const id of candidateIds(guest).filter((id) => id !== 'modlitwy')) {
      const change = setHiddenChange(current, id, true, guest)
      if (!change.ok) throw new Error(`nieoczekiwana odmowa dla ${id}: ${change.reason}`)
      current = change.prefs
    }
    expect(setHiddenChange(current, 'modlitwy', true, guest)).toEqual({ ok: false, reason: 'last' })
  })

  it('ukrycia pozycji spoza sesji zostają w zapisie, gdy zmienia się inna pozycja', () => {
    const change = setHiddenChange(prefs({ hidden: ['opinia-anonimowa'] }), 'plan', true, guest)
    expect(change.ok).toBe(true)
    if (change.ok) expect(change.prefs.hidden).toContain('opinia-anonimowa')
  })

  it('odrzuca ukrycie zakładki niedostępnej w sesji (opinia anonimowa bez włączonej funkcji)', () => {
    expect(setHiddenChange(prefs(), 'opinia-anonimowa', true, guest)).toEqual({
      ok: false,
      reason: 'unavailable',
    })
  })

  it('odrzuca ukrycie pozycji spoza rejestru (nie ma jej w rejestrze)', () => {
    expect(setHiddenChange(prefs(), 'ustawienia', true, member)).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('przywrócenie zakładki zdejmuje ją z ukrytych', () => {
    const hidden = setHiddenChange(prefs(), 'plan', true, member)
    if (!hidden.ok) throw new Error('ukrycie planu powinno się udać')
    const shown = setHiddenChange(hidden.prefs, 'plan', false, member)
    expect(shown.ok).toBe(true)
    if (shown.ok) expect(shown.prefs.hidden).not.toContain('plan')
  })

  it('gdy zapis ukrywa wszystko, efektywne ukrycia wracają do pustych (szuflada nie jest pusta)', () => {
    expect(effectiveHidden(prefs({ hidden: candidateIds(guest) }), guest)).toEqual([])
  })
})

describe('menu szuflady - kolejność (ADR-0074)', () => {
  it('domyślna kolejność to kolejność rejestru', () => {
    expect(DEFAULT_MENU_ORDER).toEqual(NAV_TABS.map((t) => t.id))
  })

  it('zapis, który nie jest obiektem, jest odrzucany', () => {
    expect(parseMenuPrefs(null)).toBeNull()
    expect(parseMenuPrefs('nie-obiekt')).toBeNull()
    expect(parseMenuPrefs([])).toBeNull()
  })

  it('pusty obiekt daje domyślną kolejność bez ukryć', () => {
    expect(parseMenuPrefs({})).toEqual({ order: [...DEFAULT_MENU_ORDER], hidden: [] })
  })

  it('pomija nieznane i zduplikowane identyfikatory, dopisuje brakujące na końcu', () => {
    const parsed = parseMenuPrefs({
      order: ['chat', 'nieznana', 'plan', 'chat'],
      hidden: ['mapa', 'nieznana', 'mapa'],
    })
    expect(parsed).not.toBeNull()
    expect(parsed!.order.slice(0, 2)).toEqual(['chat', 'plan'])
    expect(parsed!.order).toHaveLength(NAV_TABS.length)
    expect(new Set(parsed!.order).size).toBe(NAV_TABS.length)
    expect(parsed!.hidden).toEqual(['mapa'])
  })

  it('przesuwa zakładkę w obrębie widocznych, nie ruszając pozycji innych zakładek', () => {
    const next = reorderVisible(DEFAULT_MENU_ORDER, ['aktualnosci', 'plan'], 'plan', 0)
    expect(next[0]).toBe('plan')
    expect(next[DEFAULT_MENU_ORDER.indexOf('plan')]).toBe('aktualnosci')
    expect(next.filter((id) => id !== 'plan' && id !== 'aktualnosci')).toEqual(
      DEFAULT_MENU_ORDER.filter((id) => id !== 'plan' && id !== 'aktualnosci'),
    )
  })

  it('zachowuje kolejność, gdy identyfikator nie jest na liście widocznych', () => {
    expect(reorderVisible(DEFAULT_MENU_ORDER, ['aktualnosci'], 'plan', 0)).toEqual(DEFAULT_MENU_ORDER)
  })

  it('ogranicza indeks docelowy do zakresu listy widocznych', () => {
    const next = reorderVisible(DEFAULT_MENU_ORDER, ['aktualnosci', 'dokumenty'], 'aktualnosci', 99)
    expect(next[0]).toBe('dokumenty')
    expect(next[1]).toBe('aktualnosci')
  })

  it('sekcje zachowują podział: kolejność w pielgrzymce nie zmienia się przy zmianie ogólnych', () => {
    const order = reorderVisible(
      DEFAULT_MENU_ORDER,
      ['dokumenty', 'nagrania', 'aktualnosci'],
      'aktualnosci',
      0,
    )
    const sections = drawerSections(prefs({ order }), member)
    expect(sectionIds(sections, 'pilgrimage')).toEqual(['plan', 'modlitwy', 'spiewnik', 'mapa', 'chat'])
    expect(sectionIds(sections, 'general')[0]).toBe('aktualnosci')
  })

  it('szuflada idzie w kolejności zapisu w obrębie sekcji', () => {
    const order = ['kontakt', ...DEFAULT_MENU_ORDER.filter((id) => id !== 'kontakt')]
    expect(sectionIds(drawerSections(prefs({ order }), member), 'general')[0]).toBe('kontakt')
  })

  it('menu dla gościa nie zawiera opinii anonimowej, a dla zalogowanego z funkcją zawiera', () => {
    expect(sectionIds(menuSections(DEFAULT_MENU_ORDER, guest), 'general')).not.toContain('opinia-anonimowa')
    expect(sectionIds(menuSections(DEFAULT_MENU_ORDER, memberWithFeedback), 'general')).toContain(
      'opinia-anonimowa',
    )
  })
})
