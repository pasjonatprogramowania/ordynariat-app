import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PINNED_TAB_IDS,
  NAV_TABS,
  PINNED_TABS_MAX,
  PINNED_TABS_MIN,
  barTabs,
  effectivePinnedIds,
  isMenuTabVisible,
  isTabAvailable,
  nextPinnedIds,
  parsePinnedIds,
  pinScope,
  type NavAccessContext,
  type NavTab,
} from '../navTabs'

const guest: NavAccessContext = { authenticated: false, feedbackEnabled: false }
const member: NavAccessContext = { authenticated: true, feedbackEnabled: false }
const memberWithFeedback: NavAccessContext = { authenticated: true, feedbackEnabled: true }

const tab = (id: string): NavTab => {
  const found = NAV_TABS.find((t) => t.id === id)
  if (!found) throw new Error(`brak zakładki ${id}`)
  return found
}

describe('navTabs - jedno źródło prawdy', () => {
  it('identyfikatory zakładek są unikalne', () => {
    const ids = NAV_TABS.map((t) => t.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('domyślne przypięcia to pięć zakładek w kolejności menu (Modlitwa obok Śpiewnika, Czat na końcu)', () => {
    const ids = barTabs([...DEFAULT_PINNED_TAB_IDS], member).map((t) => t.id)
    expect(ids).toEqual(['plan', 'modlitwy', 'spiewnik', 'mapa', 'chat'])
  })

  it('limit to 5 zakładek (360 px) i minimum 1', () => {
    expect(PINNED_TABS_MAX).toBe(5)
    expect(PINNED_TABS_MIN).toBe(1)
  })

  it('kolejność paska wynika z kolejności menu, nie z kolejności przypinania', () => {
    const ids = barTabs(['chat', 'plan', 'modlitwy'], member).map((t) => t.id)
    expect(ids).toEqual(['plan', 'modlitwy', 'chat'])
  })
})

describe('isTabAvailable - uprawnienia', () => {
  it('zakładka publiczna jest dostępna dla gościa', () => {
    expect(isTabAvailable(tab('modlitwy'), guest)).toBe(true)
  })

  it('zakładka wymagająca logowania nie jest dostępna dla gościa', () => {
    expect(isTabAvailable(tab('plan'), guest)).toBe(false)
  })

  it('zakładka wymagająca logowania jest dostępna po zalogowaniu', () => {
    expect(isTabAvailable(tab('plan'), member)).toBe(true)
  })

  it('opinia anonimowa wymaga logowania i włączonej funkcji', () => {
    expect(isTabAvailable(tab('opinia-anonimowa'), member)).toBe(false)
    expect(isTabAvailable(tab('opinia-anonimowa'), memberWithFeedback)).toBe(true)
    expect(isTabAvailable(tab('opinia-anonimowa'), { authenticated: false, feedbackEnabled: true })).toBe(
      false,
    )
  })
})

describe('isMenuTabVisible - szuflada', () => {
  it('dla gościa pokazuje pozycje wymagające logowania, jak dotąd (prowadzą do logowania)', () => {
    expect(isMenuTabVisible(tab('plan'), guest)).toBe(true)
  })

  it('ukrywa opinię anonimową, gdy funkcja jest wyłączona', () => {
    expect(isMenuTabVisible(tab('opinia-anonimowa'), member)).toBe(false)
    expect(isMenuTabVisible(tab('opinia-anonimowa'), memberWithFeedback)).toBe(true)
  })
})

describe('parsePinnedIds - migracja zapisu', () => {
  it('pomija nieznane identyfikatory (zakładka usunięta w nowszej wersji)', () => {
    expect(parsePinnedIds(['modlitwy', 'usunieta'])).toEqual(['modlitwy'])
  })

  it('usuwa duplikaty', () => {
    expect(parsePinnedIds(['mapa', 'mapa'])).toEqual(['mapa'])
  })

  it('ignoruje elementy niebędące tekstem', () => {
    expect(parsePinnedIds([1, null, 'mapa'])).toEqual(['mapa'])
  })

  it('zwraca null dla nie-tablicy lub gdy nie zostaje żadna znana zakładka', () => {
    expect(parsePinnedIds('mapa')).toBeNull()
    expect(parsePinnedIds({})).toBeNull()
    expect(parsePinnedIds([])).toBeNull()
    expect(parsePinnedIds(['usunieta'])).toBeNull()
  })

  it('przycina zapis do limitu 5, gdyby był dłuższy', () => {
    expect(parsePinnedIds(['zapis', 'tlumacz', 'modlitwy', 'spiewnik', 'mapa', 'chat', 'plan'])).toEqual([
      'zapis',
      'tlumacz',
      'modlitwy',
      'spiewnik',
      'mapa',
    ])
  })
})

describe('nextPinnedIds - limit, minimum i uprawnienia', () => {
  it('przypina dostępną zakładkę, gdy jest miejsce', () => {
    expect(nextPinnedIds(['modlitwy'], 'tlumacz', member)).toEqual({
      ok: true,
      ids: ['modlitwy', 'tlumacz'],
    })
  })

  it('odmawia przypięcia szóstej zakładki', () => {
    const full = ['plan', 'modlitwy', 'spiewnik', 'mapa', 'chat']
    expect(nextPinnedIds(full, 'tlumacz', member)).toEqual({ ok: false, reason: 'max' })
  })

  it('odpina zakładkę, gdy zostaje co najmniej jedna', () => {
    expect(nextPinnedIds(['plan', 'modlitwy'], 'plan', member)).toEqual({
      ok: true,
      ids: ['modlitwy'],
    })
  })

  it('nie odpina ostatniej zakładki (minimum 1)', () => {
    expect(nextPinnedIds(['modlitwy'], 'modlitwy', member)).toEqual({ ok: false, reason: 'min' })
  })

  it('nie przypina zakładki niedostępnej dla gościa', () => {
    expect(nextPinnedIds(['modlitwy'], 'plan', guest)).toEqual({ ok: false, reason: 'unavailable' })
  })
})

describe('pinScope - osobne przypięcia gościa i zalogowanego', () => {
  it('zalogowany używa przypięć konta, gość własnych', () => {
    expect(pinScope(member)).toBe('member')
    expect(pinScope(guest)).toBe('guest')
  })
})

describe('effectivePinnedIds - lista widoczna w sesji', () => {
  it('pomija przypięte, ale niedostępne w tej sesji (opinia anonimowa po wyłączeniu funkcji)', () => {
    expect(effectivePinnedIds(['opinia-anonimowa', 'modlitwy', 'spiewnik'], member)).toEqual([
      'modlitwy',
      'spiewnik',
    ])
  })

  it('gdy nic z zapisu nie jest widoczne, pokazuje domyślne zakładki dostępne w sesji', () => {
    expect(effectivePinnedIds(['opinia-anonimowa'], member)).toEqual([...DEFAULT_PINNED_TAB_IDS])
    expect(effectivePinnedIds(['plan'], guest)).toEqual(['modlitwy', 'spiewnik'])
  })

  it('zwraca zakładki w kolejności menu', () => {
    expect(effectivePinnedIds(['chat', 'modlitwy'], member)).toEqual(['modlitwy', 'chat'])
  })

  it('po odfiltrowaniu została jedna widoczna zakładka i nie da się jej odpiąć (minimum 1)', () => {
    const visible = effectivePinnedIds(['plan', 'modlitwy'], guest)
    expect(visible).toEqual(['modlitwy'])
    expect(nextPinnedIds(visible, 'modlitwy', guest)).toEqual({ ok: false, reason: 'min' })
  })
})
