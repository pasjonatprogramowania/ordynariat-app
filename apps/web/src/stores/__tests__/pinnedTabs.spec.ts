import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const session = reactive({ isAuthenticated: true })
const feedback = reactive({ anonymousEnabled: false })

vi.mock('@/stores/session', () => ({ useSessionStore: () => session }))
vi.mock('@/stores/feedback', () => ({ useFeedbackStore: () => feedback }))

import { usePinnedTabsStore } from '../pinnedTabs'

const KEY = 'ordynariat:pinned-tabs:v1'
const GUEST_KEY = 'ordynariat:pinned-tabs:guest:v1'
const DEFAULTS = ['plan', 'modlitwy', 'spiewnik', 'mapa', 'chat']

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  session.isAuthenticated = true
  feedback.anonymousEnabled = false
})

describe('pinnedTabs store', () => {
  it('przy pierwszym uruchomieniu przypina domyślne zakładki', () => {
    const store = usePinnedTabsStore()
    expect(store.barTabs.map((t) => t.id)).toEqual(DEFAULTS)
  })

  it('nie zapisuje niczego, dopóki pasek nie zmieni się przez użytkownika', () => {
    usePinnedTabsStore()
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('odpięcie zakładki zapisuje wybór pod wersjonowanym kluczem i aktualizuje pasek bez przeładowania', () => {
    const store = usePinnedTabsStore()
    expect(store.togglePin('plan')).toEqual({ ok: true, ids: ['modlitwy', 'spiewnik', 'mapa', 'chat'] })
    expect(JSON.parse(localStorage.getItem(KEY) ?? 'null')).toEqual(['modlitwy', 'spiewnik', 'mapa', 'chat'])
    expect(store.barTabs.map((t) => t.id)).toEqual(['modlitwy', 'spiewnik', 'mapa', 'chat'])
  })

  it('przypina szóstą i siódmą zakładkę, a ósmej odmawia i nie zmienia zapisu (limit 7)', () => {
    const store = usePinnedTabsStore()
    expect(store.togglePin('tlumacz')).toEqual({ ok: true, ids: [...DEFAULTS, 'tlumacz'] })
    expect(store.togglePin('zapis')).toEqual({ ok: true, ids: [...DEFAULTS, 'tlumacz', 'zapis'] })
    const before = localStorage.getItem(KEY)
    expect(store.togglePin('msza')).toEqual({ ok: false, reason: 'max' })
    expect(localStorage.getItem(KEY)).toBe(before)
    expect(store.canToggle('msza')).toBe(false)
  })

  it('migruje zapis: nieznane identyfikatory są pomijane', () => {
    localStorage.setItem(KEY, JSON.stringify(['modlitwy', 'usunieta-w-nowszej-wersji']))
    const store = usePinnedTabsStore()
    expect(store.barTabs.map((t) => t.id)).toEqual(['modlitwy'])
  })

  it('uszkodzony zapis wraca do domyślnych przypięć', () => {
    localStorage.setItem(KEY, '{nie-json')
    const store = usePinnedTabsStore()
    expect(store.barTabs.map((t) => t.id)).toEqual(DEFAULTS)
  })

  it('gość widzi na pasku tylko zakładki publiczne z domyślnych przypięć', () => {
    session.isAuthenticated = false
    const store = usePinnedTabsStore()
    expect(store.barTabs.map((t) => t.id)).toEqual(['modlitwy', 'spiewnik'])
  })

  it('gość dostaje w ustawieniach tylko zakładki publiczne, w kolejności menu', () => {
    session.isAuthenticated = false
    const store = usePinnedTabsStore()
    expect(store.availableTabs.map((t) => t.id)).toEqual([
      'zapis',
      'tlumacz',
      'msza',
      'zapisane-offline',
      'modlitwy',
      'spiewnik',
    ])
  })

  it('minimum 1: gość nie odepnie ostatniej widocznej zakładki', () => {
    session.isAuthenticated = false
    const store = usePinnedTabsStore()
    expect(store.togglePin('modlitwy')).toEqual({ ok: true, ids: ['spiewnik'] })
    expect(store.togglePin('spiewnik')).toEqual({ ok: false, reason: 'min' })
  })

  it('opinia anonimowa pojawia się w dostępnych po włączeniu funkcji i zalogowaniu', () => {
    const store = usePinnedTabsStore()
    expect(store.availableTabs.map((t) => t.id)).not.toContain('opinia-anonimowa')
    feedback.anonymousEnabled = true
    expect(store.availableTabs.map((t) => t.id)).toContain('opinia-anonimowa')
  })

  it('przywróć domyślne wraca do pięciu zakładek i zapisuje je', () => {
    const store = usePinnedTabsStore()
    store.togglePin('plan')
    store.reset()
    expect(store.barTabs.map((t) => t.id)).toEqual(DEFAULTS)
    expect(JSON.parse(localStorage.getItem(KEY) ?? 'null')).toEqual(DEFAULTS)
  })

  it('przypięcia gościa są osobne: nie zajmują miejsc konta po ponownym zalogowaniu', () => {
    const store = usePinnedTabsStore()
    session.isAuthenticated = false
    expect(store.togglePin('zapis')).toEqual({ ok: true, ids: ['modlitwy', 'spiewnik', 'zapis'] })
    expect(JSON.parse(localStorage.getItem(GUEST_KEY) ?? 'null')).toEqual(['modlitwy', 'spiewnik', 'zapis'])
    expect(localStorage.getItem(KEY)).toBeNull()

    session.isAuthenticated = true
    expect(store.barTabs.map((t) => t.id)).toEqual(DEFAULTS)
    expect(store.togglePin('tlumacz')).toEqual({ ok: true, ids: [...DEFAULTS, 'tlumacz'] })
  })

  it('ukryte przypięcie (opinia anonimowa po wyłączeniu funkcji) nie zajmuje miejsca na pasku', () => {
    localStorage.setItem(KEY, JSON.stringify(['opinia-anonimowa', 'modlitwy', 'spiewnik', 'mapa', 'chat']))
    const store = usePinnedTabsStore()
    expect(store.barTabs.map((t) => t.id)).toEqual(['modlitwy', 'spiewnik', 'mapa', 'chat'])
    expect(store.togglePin('plan')).toEqual({
      ok: true,
      ids: ['modlitwy', 'spiewnik', 'mapa', 'chat', 'plan'],
    })
  })

  it('przesunięcie zmienia kolejność paska od razu i zapisuje ją pod kluczem', () => {
    const store = usePinnedTabsStore()
    expect(store.moveTab(0, 2)).toBe(true)
    const expected = ['modlitwy', 'spiewnik', 'plan', 'mapa', 'chat']
    expect(store.barTabs.map((t) => t.id)).toEqual(expected)
    expect(JSON.parse(localStorage.getItem(KEY) ?? 'null')).toEqual(expected)
  })

  it('kolejność przesunięcia przeżywa ponowne utworzenie store (odświeżenie)', () => {
    usePinnedTabsStore().moveTab(4, 0)
    setActivePinia(createPinia())
    const reloaded = usePinnedTabsStore()
    expect(reloaded.barTabs.map((t) => t.id)).toEqual(['chat', 'plan', 'modlitwy', 'spiewnik', 'mapa'])
  })

  it('przesunięcie poza zakresem nic nie zmienia i nie zapisuje', () => {
    const store = usePinnedTabsStore()
    expect(store.moveTab(0, 9)).toBe(false)
    expect(localStorage.getItem(KEY)).toBeNull()
    expect(store.barTabs.map((t) => t.id)).toEqual(DEFAULTS)
  })

  it('przesunięcie gościa zapisuje się w jego kluczu i nie rusza zapisu konta', () => {
    session.isAuthenticated = false
    const store = usePinnedTabsStore()
    expect(store.moveTab(0, 1)).toBe(true)
    expect(JSON.parse(localStorage.getItem(GUEST_KEY) ?? 'null')).toEqual(['spiewnik', 'modlitwy'])
    expect(localStorage.getItem(KEY)).toBeNull()
  })
})
