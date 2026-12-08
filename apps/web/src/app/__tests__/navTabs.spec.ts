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
  moveTab,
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

  it('limit to 7 zakładek (ADR-0072) i minimum 1', () => {
    expect(PINNED_TABS_MAX).toBe(7)
    expect(PINNED_TABS_MIN).toBe(1)
  })

  it('kolejność paska wynika z zapisu, nie z kolejności menu (ADR-0072)', () => {
    const ids = barTabs(['chat', 'plan', 'modlitwy'], member).map((t) => t.id)
    expect(ids).toEqual(['chat', 'plan', 'modlitwy'])
  })
})

describe('moveTab - zmiana kolejności przypięć', () => {
  it('przesuwa w górę (z dołu na środek)', () => {
    expect(moveTab(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'c', 'b'])
  })

  it('przesuwa w dół (z góry na środek)', () => {
    expect(moveTab(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c'])
  })

  it('przesuwa na początek', () => {
    expect(moveTab(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b'])
  })

  it('przesuwa na koniec', () => {
    expect(moveTab(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a'])
  })

  it('poza zakresem albo bez zmiany pozycji zwraca tę samą kolejność', () => {
    expect(moveTab(['a', 'b'], 0, 2)).toEqual(['a', 'b'])
    expect(moveTab(['a', 'b'], -1, 0)).toEqual(['a', 'b'])
    expect(moveTab(['a', 'b'], 1, 1)).toEqual(['a', 'b'])
  })

  it('nie zmienia tablicy wejściowej', () => {
    const ids = ['a', 'b', 'c']
    moveTab(ids, 0, 2)
    expect(ids).toEqual(['a', 'b', 'c'])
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

  it('przycina zapis do limitu 7, gdyby był dłuższy', () => {
    expect(parsePinnedIds(['zapis', 'tlumacz', 'modlitwy', 'spiewnik', 'mapa', 'chat', 'plan', 'msza'])).toEqual([
      'zapis',
      'tlumacz',
      'modlitwy',
      'spiewnik',
      'mapa',
      'chat',
      'plan',
    ])
  })

  it('zachowuje kolejność zapisu (kolejność paska)', () => {
    expect(parsePinnedIds(['chat', 'plan', 'modlitwy'])).toEqual(['chat', 'plan', 'modlitwy'])
  })
})

describe('nextPinnedIds - limit, minimum i uprawnienia', () => {
  it('przypina dostępną zakładkę, gdy jest miejsce', () => {
    expect(nextPinnedIds(['modlitwy'], 'tlumacz', member)).toEqual({
      ok: true,
      ids: ['modlitwy', 'tlumacz'],
    })
  })

  it('przypina siódmą zakładkę (limit 7)', () => {
    const almostFull = ['plan', 'modlitwy', 'spiewnik', 'mapa', 'chat', 'zapis']
    expect(nextPinnedIds(almostFull, 'tlumacz', member)).toEqual({
      ok: true,
      ids: [...almostFull, 'tlumacz'],
    })
  })

  it('odmawia przypięcia ósmej zakładki', () => {
    const full = ['plan', 'modlitwy', 'spiewnik', 'mapa', 'chat', 'zapis', 'tlumacz']
    expect(nextPinnedIds(full, 'msza', member)).toEqual({ ok: false, reason: 'max' })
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

  it('zwraca zakładki w kolejności zapisu (ADR-0072)', () => {
    expect(effectivePinnedIds(['chat', 'modlitwy'], member)).toEqual(['chat', 'modlitwy'])
  })

  it('po odfiltrowaniu została jedna widoczna zakładka i nie da się jej odpiąć (minimum 1)', () => {
    const visible = effectivePinnedIds(['plan', 'modlitwy'], guest)
    expect(visible).toEqual(['modlitwy'])
    expect(nextPinnedIds(visible, 'modlitwy', guest)).toEqual({ ok: false, reason: 'min' })
  })
})
