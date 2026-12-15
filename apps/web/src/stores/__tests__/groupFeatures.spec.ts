// ADR-0093 (#472): wyłączone funkcje grupy - źródło grupy, cache offline, izolacja, wylogowanie.
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const repos = {
  participants: { getMine: vi.fn() },
  groups: { getById: vi.fn() },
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
    repos.groups.getById.mockResolvedValue(group('gA', ['asystent', 'msza']))
    const store = useGroupFeaturesStore()
    await store.refresh('p1')

    expect(repos.groups.getById).toHaveBeenCalledWith('gA')
    expect(store.disabled).toEqual(['asystent', 'msza'])
    expect(JSON.parse(localStorage.getItem(KEY) ?? 'null')).toEqual({
      groupId: 'gA',
      disabled: ['asystent', 'msza'],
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
    localStorage.setItem(KEY, JSON.stringify({ groupId: 'gA', disabled: ['asystent'] }))
    repos.participants.getMine.mockResolvedValue({
      ok: true,
      data: [{ pilgrimage: 'p1', status: 'confirmed' }],
    })
    const store = useGroupFeaturesStore()
    await store.refresh('p1')
    expect(store.disabled).toEqual([])
  })

  it('offline: błąd sieci zostawia ostatnią znaną listę z cache', async () => {
    localStorage.setItem(KEY, JSON.stringify({ groupId: 'gA', disabled: ['asystent'] }))
    repos.participants.getMine.mockResolvedValue({ ok: false, error: { kind: 'network' } })
    const store = useGroupFeaturesStore()
    expect(store.disabled).toEqual(['asystent'])
    await store.refresh('p1')
    expect(store.disabled).toEqual(['asystent'])
  })

  it('uszkodzony albo podrobiony cache (zakładka rdzeniowa) jest ignorowany', () => {
    localStorage.setItem(KEY, JSON.stringify({ groupId: 'gA', disabled: ['plan'] }))
    expect(useGroupFeaturesStore().disabled).toEqual([])
  })

  it('wylogowanie czyści listę i cache', () => {
    localStorage.setItem(KEY, JSON.stringify({ groupId: 'gA', disabled: ['asystent'] }))
    const store = useGroupFeaturesStore()
    store.clear()
    expect(store.disabled).toEqual([])
    expect(localStorage.getItem(KEY)).toBeNull()
  })
})
