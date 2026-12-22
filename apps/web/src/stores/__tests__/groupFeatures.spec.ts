// ADR-0093 (#472): wyłączone funkcje grupy - źródło grupy, cache offline, izolacja, wylogowanie.
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const repos = {
  participants: { getMine: vi.fn() },
  groups: { getById: vi.fn() },
  pilgrimages: { findFresh: vi.fn() },
}
const session = reactive({
  isAuthenticated: true,
  userId: 'u1' as string | null,
  user: null as { guardianGroup?: string } | null,
  loadRepos: async () => repos,
})

vi.mock('@/stores/session', () => ({ useSessionStore: () => session }))

import { useGroupFeaturesStore } from '../groupFeatures'

const KEY = 'ordynariat:web:group-features:v1'
const group = (id: string, disabledFeatures: string[]) => ({
  ok: true,
  data: { id, pilgrimage: 'p1', name: id, disabledFeatures },
})

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  session.isAuthenticated = true
  session.userId = 'u1'
  session.user = null
  repos.participants.getMine.mockReset()
  repos.groups.getById.mockReset()
  repos.pilgrimages.findFresh.mockReset()
  repos.pilgrimages.findFresh.mockResolvedValue({ ok: true, data: { id: 'p1', chatDisabled: false } })
})

describe('groupFeatures store', () => {
  it('brak cache = wszystkie funkcje włączone', () => {
    expect(useGroupFeaturesStore().disabled).toEqual([])
  })

  it('pielgrzym: grupa z zapisu na aktywną pielgrzymkę; lista trafia do cache', async () => {
    repos.participants.getMine.mockResolvedValue({
      ok: true,
      data: [
        { pilgrimage: 'p0', group: 'gX', status: 'confirmed' },
        { pilgrimage: 'p1', group: 'gA', status: 'confirmed' },
      ],
    })
    repos.groups.getById.mockResolvedValue(group('gA', ['nagrania', 'msza']))
    const store = useGroupFeaturesStore()
    await store.refresh('p1')

    expect(repos.groups.getById).toHaveBeenCalledWith('gA', { fresh: true })
    expect(repos.pilgrimages.findFresh).toHaveBeenCalledWith('p1')
    expect(store.disabled).toEqual(['nagrania', 'msza'])
    expect(JSON.parse(localStorage.getItem(KEY) ?? 'null')).toEqual({
      groupId: 'gA',
      disabled: ['nagrania', 'msza'],
      chatDisabled: false,
    })
  })

  it('opiekun: grupa z konta (guardian_group), bez pytania o zapisy', async () => {
    session.user = { guardianGroup: 'gA' }
    repos.groups.getById.mockResolvedValue(group('gA', ['chat']))
    const store = useGroupFeaturesStore()
    await store.refresh('p1')

    expect(repos.participants.getMine).not.toHaveBeenCalled()
    expect(store.disabled).toEqual(['chat'])
  })

  it('użytkownik bez grupy (grupa B bez flag albo brak przypisania) ma wszystko włączone', async () => {
    localStorage.setItem(KEY, JSON.stringify({ groupId: 'gA', disabled: ['nagrania'] }))
    repos.participants.getMine.mockResolvedValue({
      ok: true,
      data: [{ pilgrimage: 'p1', status: 'confirmed' }],
    })
    const store = useGroupFeaturesStore()
    await store.refresh('p1')
    expect(store.disabled).toEqual([])
  })

  it('offline: błąd sieci zostawia ostatnią znaną listę z cache', async () => {
    localStorage.setItem(KEY, JSON.stringify({ groupId: 'gA', disabled: ['nagrania'] }))
    repos.participants.getMine.mockResolvedValue({ ok: false, error: { kind: 'network' } })
    const store = useGroupFeaturesStore()
    expect(store.disabled).toEqual(['nagrania'])
    await store.refresh('p1')
    expect(store.disabled).toEqual(['nagrania'])
  })

  it('uszkodzony albo podrobiony cache (zakładka rdzeniowa) jest ignorowany', () => {
    localStorage.setItem(KEY, JSON.stringify({ groupId: 'gA', disabled: ['plan'] }))
    expect(useGroupFeaturesStore().disabled).toEqual([])
  })

  it('wylogowanie czyści listę i cache', () => {
    localStorage.setItem(KEY, JSON.stringify({ groupId: 'gA', disabled: ['nagrania'] }))
    const store = useGroupFeaturesStore()
    store.clear()
    expect(store.disabled).toEqual([])
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('wylogowanie w trakcie odświeżania unieważnia je: store i cache zostają puste', async () => {
    localStorage.setItem(KEY, JSON.stringify({ groupId: 'gA', disabled: ['nagrania'] }))
    session.user = { guardianGroup: 'gA' }
    repos.groups.getById.mockResolvedValue(group('gA', ['nagrania']))
    let resolvePilgrimage!: (value: unknown) => void
    const pilgrimagePromise = new Promise((resolve) => {
      resolvePilgrimage = resolve
    })
    repos.pilgrimages.findFresh.mockImplementationOnce(() => pilgrimagePromise)
    const store = useGroupFeaturesStore()

    const pending = store.refresh('p1')
    store.clear()
    resolvePilgrimage({ ok: true, data: { id: 'p1', chatDisabled: true } })
    await pending

    expect(store.disabled).toEqual([])
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('zmiana użytkownika w trakcie odświeżania zatrzymuje zapis', async () => {
    session.user = { guardianGroup: 'gA' }
    repos.groups.getById.mockResolvedValue(group('gA', ['nagrania']))
    let resolvePilgrimage!: (value: unknown) => void
    const pilgrimagePromise = new Promise((resolve) => {
      resolvePilgrimage = resolve
    })
    repos.pilgrimages.findFresh.mockImplementationOnce(() => pilgrimagePromise)
    const store = useGroupFeaturesStore()

    const pending = store.refresh('p1')
    session.userId = 'u2'
    resolvePilgrimage({ ok: true, data: { id: 'p1', chatDisabled: false } })
    await pending

    expect(store.disabled).toEqual([])
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  // ADR-0117: czat wyłącza pielgrzymka (dla wszystkich) albo grupa - suma obu źródeł.
  it('osoba bez grupy: flaga czatu pielgrzymki wyłącza czat', async () => {
    repos.participants.getMine.mockResolvedValue({
      ok: true,
      data: [{ pilgrimage: 'p1', status: 'confirmed' }],
    })
    repos.pilgrimages.findFresh.mockResolvedValue({ ok: true, data: { id: 'p1', chatDisabled: true } })
    const store = useGroupFeaturesStore()
    await store.refresh('p1')

    expect(repos.groups.getById).not.toHaveBeenCalled()
    expect(store.disabled).toEqual(['chat'])
  })

  it('suma bez duplikatów: grupa już wyłącza czat, flaga pielgrzymki go nie dubluje', async () => {
    repos.participants.getMine.mockResolvedValue({
      ok: true,
      data: [{ pilgrimage: 'p1', group: 'gA', status: 'confirmed' }],
    })
    repos.groups.getById.mockResolvedValue(group('gA', ['chat', 'nagrania']))
    repos.pilgrimages.findFresh.mockResolvedValue({ ok: true, data: { id: 'p1', chatDisabled: true } })
    const store = useGroupFeaturesStore()
    await store.refresh('p1')

    expect(store.disabled).toEqual(['chat', 'nagrania'])
  })

  it('flaga grupy zostaje i wraca, gdy czat pielgrzymki jest znów włączony', async () => {
    repos.participants.getMine.mockResolvedValue({
      ok: true,
      data: [{ pilgrimage: 'p1', group: 'gA', status: 'confirmed' }],
    })
    repos.groups.getById.mockResolvedValue(group('gA', ['nagrania']))
    repos.pilgrimages.findFresh.mockResolvedValue({ ok: true, data: { id: 'p1', chatDisabled: true } })
    const store = useGroupFeaturesStore()

    await store.refresh('p1')
    expect(store.disabled).toEqual(['nagrania', 'chat'])

    repos.pilgrimages.findFresh.mockResolvedValue({ ok: true, data: { id: 'p1', chatDisabled: false } })
    await store.refresh('p1')
    expect(store.disabled).toEqual(['nagrania'])
  })

  it('cache mówi włączony, sieć wyłącza czat: flaga z sieci wygrywa', async () => {
    localStorage.setItem(KEY, JSON.stringify({ groupId: 'gA', disabled: [], chatDisabled: false }))
    session.user = { guardianGroup: 'gA' }
    repos.groups.getById.mockResolvedValue(group('gA', []))
    repos.pilgrimages.findFresh.mockResolvedValue({ ok: true, data: { id: 'p1', chatDisabled: true } })
    const store = useGroupFeaturesStore()
    await store.refresh('p1')

    expect(store.disabled).toEqual(['chat'])
  })

  it('cache mówi wyłączony, sieć włącza czat: flaga z sieci wygrywa w drugą stronę', async () => {
    localStorage.setItem(KEY, JSON.stringify({ groupId: 'gA', disabled: [], chatDisabled: true }))
    session.user = { guardianGroup: 'gA' }
    repos.groups.getById.mockResolvedValue(group('gA', []))
    repos.pilgrimages.findFresh.mockResolvedValue({ ok: true, data: { id: 'p1', chatDisabled: false } })
    const store = useGroupFeaturesStore()
    await store.refresh('p1')

    expect(store.disabled).toEqual([])
  })

  it('błąd sieci przy odczycie pielgrzymki zostawia ostatnią flagę czatu', async () => {
    localStorage.setItem(KEY, JSON.stringify({ groupId: 'gA', disabled: [], chatDisabled: true }))
    session.user = { guardianGroup: 'gA' }
    repos.groups.getById.mockResolvedValue(group('gA', []))
    repos.pilgrimages.findFresh.mockResolvedValue({ ok: false, error: { kind: 'network' } })
    const store = useGroupFeaturesStore()
    await store.refresh('p1')

    expect(store.disabled).toEqual(['chat'])
  })

  it('późna odpowiedź starszego odświeżenia nie nadpisuje nowszej', async () => {
    localStorage.setItem(KEY, JSON.stringify({ groupId: 'gA', disabled: [] }))
    session.user = { guardianGroup: 'gA' }
    repos.groups.getById.mockResolvedValue(group('gA', []))
    let resolveOlder!: (value: unknown) => void
    repos.pilgrimages.findFresh
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOlder = resolve
          }),
      )
      .mockResolvedValueOnce({ ok: true, data: { id: 'p1', chatDisabled: false } })
    const store = useGroupFeaturesStore()

    const older = store.refresh('p1')
    const newer = store.refresh('p1')
    await newer
    resolveOlder({ ok: true, data: { id: 'p1', chatDisabled: true } })
    await older

    expect(store.disabled).toEqual([])
  })

  it('restart offline: flaga pielgrzymki z cache działa bez sieci, a stary wpis nadal się czyta', () => {
    localStorage.setItem(KEY, JSON.stringify({ groupId: 'gA', disabled: ['nagrania'], chatDisabled: true }))
    expect(useGroupFeaturesStore().disabled).toEqual(['nagrania', 'chat'])

    localStorage.setItem(KEY, JSON.stringify({ groupId: 'gA', disabled: ['nagrania'] }))
    setActivePinia(createPinia())
    expect(useGroupFeaturesStore().disabled).toEqual(['nagrania'])
  })

  it('bez zmiany danych zostaje ta sama referencja listy (bootstrap nie recheckuje)', async () => {
    repos.participants.getMine.mockResolvedValue({
      ok: true,
      data: [{ pilgrimage: 'p1', group: 'gA', status: 'confirmed' }],
    })
    repos.groups.getById.mockResolvedValue(group('gA', ['nagrania']))
    repos.pilgrimages.findFresh.mockResolvedValue({ ok: true, data: { id: 'p1', chatDisabled: true } })
    const store = useGroupFeaturesStore()

    await store.refresh('p1')
    const first = store.disabled
    await store.refresh('p1')

    expect(store.disabled).toBe(first)
  })

  it('błąd sieci nie gubi znanej listy grupy', async () => {
    localStorage.setItem(KEY, JSON.stringify({ groupId: 'gA', disabled: ['nagrania'] }))
    repos.participants.getMine.mockResolvedValue({ ok: false, error: { kind: 'network' } })
    repos.pilgrimages.findFresh.mockResolvedValue({ ok: false, error: { kind: 'network' } })
    const store = useGroupFeaturesStore()

    await store.refresh('p1')

    expect(store.disabled).toEqual(['nagrania'])
  })

  it('pielgrzymka niewidoczna dla konta (brak przypisania) zostawia ostatnią znaną flagę czatu', async () => {
    session.user = { guardianGroup: 'gA' }
    const store = useGroupFeaturesStore()
    store.setPilgrimageChatDisabled(true)
    repos.groups.getById.mockResolvedValue(group('gA', []))
    repos.pilgrimages.findFresh.mockResolvedValue({ ok: true, data: null })

    await store.refresh('p1')

    expect(store.disabled).toEqual(['chat'])
  })
})
