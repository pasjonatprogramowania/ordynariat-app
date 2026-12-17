// ADR-0093 (#472): wyłączone funkcje grupy w menu, pasku, przypięciach i trasach.
import { describe, expect, it } from 'vitest'
import {
  NAV_TABS,
  barTabs,
  effectivePinnedIds,
  isMenuTabVisible,
  isTabAvailable,
  menuSections,
  nextPinnedIds,
  tabIdForRoute,
  type NavAccessContext,
  type NavTab,
} from '../navTabs'

const tab = (id: string): NavTab => {
  const found = NAV_TABS.find((t) => t.id === id)
  if (!found) throw new Error(`brak zakładki ${id}`)
  return found
}

const groupA: NavAccessContext = {
  authenticated: true,
  feedbackEnabled: false,
  disabledFeatures: ['nagrania', 'msza', 'chat'],
}
const groupB: NavAccessContext = { authenticated: true, feedbackEnabled: false, disabledFeatures: [] }

describe('flagi funkcji grupy (ADR-0093)', () => {
  it('wyłączona funkcja jest niedostępna i znika z szuflady; grupa B bez zmian', () => {
    expect(isTabAvailable(tab('nagrania'), groupA)).toBe(false)
    expect(isMenuTabVisible(tab('msza'), groupA)).toBe(false)
    expect(isTabAvailable(tab('nagrania'), groupB)).toBe(true)
    expect(isMenuTabVisible(tab('msza'), groupB)).toBe(true)
    const ids = menuSections(
      NAV_TABS.map((t) => t.id),
      groupA,
    ).flatMap((section) => section.tabs.map((t) => t.id))
    expect(ids).not.toContain('nagrania')
    expect(ids).not.toContain('msza')
    expect(ids).toContain('plan')
  })

  it('brak listy = wszystko włączone (offline bez cache)', () => {
    const ctx: NavAccessContext = { authenticated: true, feedbackEnabled: false }
    expect(isTabAvailable(tab('nagrania'), ctx)).toBe(true)
  })

  it('wyłączona przypięta zakładka wypada z paska; same wyłączone = pasek domyślny, nie pusty', () => {
    expect(barTabs(['chat', 'plan'], groupA).map((t) => t.id)).toEqual(['plan'])
    expect(effectivePinnedIds(['chat', 'nagrania'], groupA)).toEqual(['plan', 'modlitwy', 'spiewnik', 'mapa'])
  })

  it('nie da się przypiąć wyłączonej zakładki', () => {
    expect(nextPinnedIds(['plan'], 'nagrania', groupA)).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('trasa należy do zakładki po id albo trasie podrzędnej', () => {
    expect(tabIdForRoute('msza')).toBe('msza')
    expect(tabIdForRoute('chat-room')).toBe('chat')
    expect(tabIdForRoute('utwor')).toBe('spiewnik')
    expect(tabIdForRoute('ustawienia')).toBeNull()
    expect(tabIdForRoute(undefined)).toBeNull()
  })
})
