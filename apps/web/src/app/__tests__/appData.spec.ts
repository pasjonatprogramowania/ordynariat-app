import { flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  session: {
    isAuthenticated: false,
    user: null as { email?: string } | null,
    expiresAt: null as string | null,
    restore: vi.fn(),
    refresh: vi.fn().mockResolvedValue({ ok: true }),
    refreshUser: vi.fn().mockResolvedValue({ ok: true }),
  },
  pilgrimage: {
    pilgrimages: [] as { id: string }[],
    activeId: '',
    active: null as { id: string } | null,
    loading: false,
    load: vi.fn().mockResolvedValue(undefined),
  },
  library: { lastUpdatedAt: null as string | null, load: vi.fn().mockResolvedValue(undefined) },
  favorites: { load: vi.fn().mockResolvedValue(undefined), clear: vi.fn() },
  userPoints: { load: vi.fn().mockResolvedValue(undefined) },
  feedback: { loadSettings: vi.fn().mockResolvedValue(undefined) },
  queue: {
    flush: vi.fn().mockResolvedValue(undefined),
    clear: vi.fn().mockResolvedValue(undefined),
  },
}))

const proxies = vi.hoisted(() => ({
  session: null as unknown as typeof state.session,
  pilgrimage: null as unknown as typeof state.pilgrimage,
}))

vi.mock('@/stores/session', async () => {
  const { reactive } = await import('vue')
  proxies.session = reactive(state.session)
  return { useSessionStore: () => proxies.session }
})

vi.mock('@/stores/pilgrimage', async () => {
  const { reactive } = await import('vue')
  proxies.pilgrimage = reactive(state.pilgrimage)
  return { usePilgrimageStore: () => proxies.pilgrimage }
})

vi.mock('@/stores/library', async () => {
  const { reactive } = await import('vue')
  return { useLibraryStore: () => reactive(state.library) }
})

vi.mock('@/stores/favorites', async () => {
  const { reactive } = await import('vue')
  return { useFavoritesStore: () => reactive(state.favorites) }
})

vi.mock('@/stores/userPoints', async () => {
  const { reactive } = await import('vue')
  return { useUserPointsStore: () => reactive(state.userPoints) }
})

vi.mock('@/stores/feedback', async () => {
  const { reactive } = await import('vue')
  return { useFeedbackStore: () => reactive(state.feedback) }
})

vi.mock('@/app/queue', () => ({ writeQueue: state.queue }))

import { initAppData } from '../appData'

describe('initAppData', () => {
  beforeEach(() => {
    state.session.isAuthenticated = false
    state.session.user = null
    state.pilgrimage.active = null
    state.pilgrimage.activeId = ''
    state.pilgrimage.pilgrimages = []
    for (const fn of Object.values(state.pilgrimage)) {
      if (typeof fn === 'function' && 'mockClear' in fn) fn.mockClear()
    }
    state.library.load.mockClear()
    state.favorites.load.mockClear()
    state.userPoints.load.mockClear()
  })

  it('po zalogowaniu ładuje pielgrzymki, żeby pokazać przypisaną lub wybór', async () => {
    const dispose = initAppData(() => {})
    await flushPromises()
    state.pilgrimage.load.mockClear()

    proxies.session.isAuthenticated = true
    await flushPromises()

    expect(state.pilgrimage.load).toHaveBeenCalledTimes(1)
    dispose()
  })
})
