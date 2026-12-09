import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const session = reactive({ isAuthenticated: true })
const feedback = reactive({ anonymousEnabled: false })

vi.mock('@/stores/session', () => ({ useSessionStore: () => session }))
vi.mock('@/stores/feedback', () => ({ useFeedbackStore: () => feedback }))

import { useMenuTabsStore } from '../menuTabs'
import { usePinnedTabsStore } from '../pinnedTabs'

const KEY = 'ordynariat:menu-tabs:v1'
const GUEST_KEY = 'ordynariat:menu-tabs:guest:v1'
const ORDER = [
  'zapis',
  'moje-konto',
  'aktualnosci',
  'dokumenty',
  'nagrania',
  'dysk',
  'tlumacz',
  'msza',
  'asystent',
  'zapisane-offline',
  'opinia-anonimowa',
  'kontakt',
  'plan',
  'modlitwy',
  'spiewnik',
  'mapa',
  'chat',
]
const GENERAL = ORDER.slice(0, 12).filter((id) => id !== 'opinia-anonimowa')
const PILGRIMAGE = ['plan', 'modlitwy', 'spiewnik', 'mapa', 'chat']

const drawerIds = (store: ReturnType<typeof useMenuTabsStore>, key: 'general' | 'pilgrimage'): string[] =>
  store.drawerSections.find((s) => s.key === key)?.tabs.map((t) => t.id) ?? []

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  session.isAuthenticated = true
  feedback.anonymousEnabled = false
})

describe('menuTabs store - szuflada (ADR-0074)', () => {
  it('przy pierwszym uruchomieniu menu jest w kolejności rejestru i nic nie jest ukryte', () => {
    const store = useMenuTabsStore()
    expect(drawerIds(store, 'general')).toEqual(GENERAL)
    expect(drawerIds(store, 'pilgrimage')).toEqual(PILGRIMAGE)
  })

  it('nie zapisuje niczego, dopóki użytkownik nie zmieni menu', () => {
    useMenuTabsStore()
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('ukrycie zapisuje wybór pod wersjonowanym kluczem i znika z szuflady', () => {
    const store = useMenuTabsStore()
    expect(store.setHidden('dokumenty', true)).toEqual({ ok: true })
    expect(JSON.parse(localStorage.getItem(KEY) ?? 'null')).toEqual({ order: ORDER, hidden: ['dokumenty'] })
    expect(drawerIds(store, 'general')).not.toContain('dokumenty')
    expect(store.isHidden('dokumenty')).toBe(true)
  })

  it('ukrycie zakładki przypiętej nie zmienia paska dolnego', () => {
    const pinned = usePinnedTabsStore()
    const menu = useMenuTabsStore()
    expect(pinned.barTabs.map((t) => t.id)).toContain('plan')
    menu.setHidden('plan', true)
    expect(drawerIds(menu, 'pilgrimage')).not.toContain('plan')
    expect(pinned.barTabs.map((t) => t.id)).toContain('plan')
  })

  it('odmawia ukrycia ostatniej widocznej zakładki i nie zapisuje zmiany', () => {
    session.isAuthenticated = false
    const store = useMenuTabsStore()
    for (const id of [...GENERAL, ...PILGRIMAGE].filter((id) => id !== 'zapis' && id !== 'modlitwy')) {
      expect(store.setHidden(id, true).ok).toBe(true)
    }
    expect(store.setHidden('zapis', true)).toEqual({ ok: true })
    expect(store.setHidden('modlitwy', true)).toEqual({ ok: false, reason: 'last' })
    expect(store.isHidden('modlitwy')).toBe(false)
  })

  it('moveTo przesuwa w obrębie sekcji i zmienia szufladę od razu', () => {
    const store = useMenuTabsStore()
    store.moveTo('general', 'kontakt', 0)
    expect(drawerIds(store, 'general')[0]).toBe('kontakt')
    expect(JSON.parse(localStorage.getItem(KEY) ?? 'null').order[0]).toBe('kontakt')
  })

  it('moveTo nie przenosi zakładki do drugiej sekcji', () => {
    const store = useMenuTabsStore()
    store.moveTo('general', 'zapis', 99)
    expect(drawerIds(store, 'pilgrimage')).toEqual(PILGRIMAGE)
  })

  it('przywróć domyślne wraca do kolejności rejestru i zapisuje pusty zestaw ukryć', () => {
    const store = useMenuTabsStore()
    store.setHidden('dokumenty', true)
    store.moveTo('general', 'kontakt', 0)
    store.reset()
    expect(drawerIds(store, 'general')).toEqual(GENERAL)
    expect(JSON.parse(localStorage.getItem(KEY) ?? 'null')).toEqual({ order: ORDER, hidden: [] })
  })

  it('gość i zalogowany mają osobne ustawienia menu', () => {
    const store = useMenuTabsStore()
    session.isAuthenticated = false
    store.setHidden('msza', true)
    expect(JSON.parse(localStorage.getItem(GUEST_KEY) ?? 'null').hidden).toEqual(['msza'])
    expect(localStorage.getItem(KEY)).toBeNull()

    session.isAuthenticated = true
    expect(drawerIds(store, 'general')).toContain('msza')
  })

  it('uszkodzony zapis wraca do domyślnego menu', () => {
    localStorage.setItem(KEY, '{nie-json')
    const store = useMenuTabsStore()
    expect(drawerIds(store, 'general')).toEqual(GENERAL)
  })

  it('nieznane identyfikatory są pomijane, a brakujące dopisywane w kolejności rejestru', () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({ order: ['kontakt', 'usunieta-w-nowszej-wersji'], hidden: ['usunieta'] }),
    )
    const store = useMenuTabsStore()
    expect(drawerIds(store, 'general')[0]).toBe('kontakt')
    expect(drawerIds(store, 'general')).toHaveLength(GENERAL.length)
  })

  it('zapis ukrywający wszystko nie zostawia pustej szuflady', () => {
    localStorage.setItem(KEY, JSON.stringify({ order: ORDER, hidden: ORDER }))
    const store = useMenuTabsStore()
    expect(drawerIds(store, 'general')).toEqual(GENERAL)
    expect(drawerIds(store, 'pilgrimage')).toEqual(PILGRIMAGE)
  })

  it('po wyłączeniu funkcji opinii zapis z pełnym zestawem ukryć nie blokuje ukrycia i nie przestaje działać', () => {
    // Zapis z czasów, gdy opinia była włączona: ukryte wszystko poza nią.
    localStorage.setItem(
      KEY,
      JSON.stringify({ order: ORDER, hidden: ORDER.filter((id) => id !== 'opinia-anonimowa') }),
    )
    const store = useMenuTabsStore()
    expect(store.canHide('zapis')).toBe(true)
    expect(store.setHidden('zapis', true)).toEqual({ ok: true })
    expect(drawerIds(store, 'general')).not.toContain('zapis')
    expect(drawerIds(store, 'general')).toHaveLength(GENERAL.length - 1)
    expect(drawerIds(store, 'pilgrimage')).toEqual(PILGRIMAGE)
  })
})
