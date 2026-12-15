import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'

const state = vi.hoisted(() => {
  const order: string[] = []
  return {
    order,
    session: {
      isAuthenticated: false,
      user: null as { email?: string } | null,
      expiresAt: null as string | null,
      restore: vi.fn(() => {
        order.push('restore')
      }),
      refresh: vi.fn().mockResolvedValue({ ok: true }),
      refreshUser: vi.fn().mockResolvedValue({ ok: true }),
      logout: vi.fn(),
      handoffToAdmin: vi.fn(),
    },
    pilgrimage: {
      pilgrimages: [] as { id: string }[],
      activeId: '',
      active: null as { id: string } | null,
      loading: false,
      load: vi.fn().mockResolvedValue(undefined),
    },
    library: {
      lastUpdatedAt: null as string | null,
      stale: false,
      load: vi.fn().mockResolvedValue(undefined),
    },
    favorites: { load: vi.fn().mockResolvedValue(undefined), clear: vi.fn() },
    userPoints: { load: vi.fn().mockResolvedValue(undefined), clear: vi.fn() },
    groupFeatures: { refresh: vi.fn().mockResolvedValue(undefined), clear: vi.fn() },
    feedback: { loadSettings: vi.fn().mockResolvedValue(undefined) },
    chat: { stopRealtime: vi.fn(), resetState: vi.fn() },
    queue: {
      list: vi.fn().mockResolvedValue([]),
      resetBackoff: vi.fn().mockResolvedValue(undefined),
      flush: vi.fn(async () => {
        order.push('flush')
      }),
      clear: vi.fn().mockResolvedValue(undefined),
    },
    markSessionReady: vi.fn(() => {
      order.push('mark')
    }),
  }
})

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

vi.mock('@/stores/groupFeatures', async () => {
  const { reactive } = await import('vue')
  return { useGroupFeaturesStore: () => reactive(state.groupFeatures) }
})

vi.mock('@/stores/feedback', async () => {
  const { reactive } = await import('vue')
  return { useFeedbackStore: () => reactive(state.feedback) }
})

vi.mock('@/stores/chat', async () => {
  const { reactive } = await import('vue')
  return { useChatStore: () => reactive(state.chat) }
})

const clearAssistantData = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('@/features/assistant/storage', () => ({ clearAssistantData }))

vi.mock('@/app/queue', () => ({
  writeQueue: state.queue,
  markSessionReady: state.markSessionReady,
}))

import { initAppData } from '../appData'

describe('initAppData', () => {
  beforeEach(() => {
    state.session.isAuthenticated = false
    state.session.user = null
    state.session.expiresAt = null
    state.session.refresh.mockReset().mockResolvedValue({ ok: true })
    state.session.refreshUser.mockReset().mockResolvedValue({ ok: true })
    state.session.logout.mockReset()
    state.pilgrimage.active = null
    state.pilgrimage.activeId = ''
    state.pilgrimage.pilgrimages = []
    state.order.length = 0
    for (const fn of Object.values(state.pilgrimage)) {
      if (typeof fn === 'function' && 'mockClear' in fn) fn.mockClear()
    }
    state.library.load.mockClear()
    state.favorites.load.mockClear()
    state.userPoints.load.mockClear()
    state.chat.stopRealtime.mockClear()
    state.session.restore.mockClear()
    state.queue.resetBackoff.mockClear()
    state.queue.flush.mockClear()
    state.queue.clear.mockClear()
    state.markSessionReady.mockClear()
  })

  it('startuje offline z zapisaną pielgrzymką, gdy lista jest niedostępna', async () => {
    state.session.isAuthenticated = true
    state.pilgrimage.active = null
    state.pilgrimage.activeId = 'p1'
    const dispose = initAppData(() => {})
    await flushPromises()

    expect(state.library.load).toHaveBeenCalledWith('p1')
    dispose()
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

  it('po wylogowaniu logowanie czeka na oczyszczenie asystenta', async () => {
    state.session.isAuthenticated = true
    const dispose = initAppData(() => {})
    await flushPromises()
    state.pilgrimage.load.mockClear()

    let release!: () => void
    clearAssistantData.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        }),
    )
    proxies.session.isAuthenticated = false
    await flushPromises()
    expect(clearAssistantData).toHaveBeenCalledTimes(1)

    proxies.session.isAuthenticated = true
    await flushPromises()
    expect(state.pilgrimage.load).not.toHaveBeenCalled()

    release()
    await flushPromises()
    expect(state.pilgrimage.load).toHaveBeenCalledTimes(1)
    dispose()
  })

  it('odtwarza sesję przed pierwszym flush kolejki', async () => {
    state.session.isAuthenticated = true
    const dispose = initAppData(() => {})
    await flushPromises()

    expect(state.order.indexOf('restore')).toBeGreaterThanOrEqual(0)
    expect(state.order.indexOf('restore')).toBeLessThan(state.order.indexOf('mark'))
    expect(state.order.indexOf('mark')).toBeLessThan(state.order.indexOf('flush'))
    dispose()
  })

  it('nie czyści kolejki po wylogowaniu ani po 401', async () => {
    state.session.isAuthenticated = true
    const dispose = initAppData(() => {})
    await flushPromises()
    state.queue.clear.mockClear()

    proxies.session.isAuthenticated = false
    await flushPromises()

    expect(state.queue.clear).not.toHaveBeenCalled()
    dispose()
  })

  it('po powrocie sieci odświeża dane z pominięciem cache', async () => {
    state.session.isAuthenticated = true
    state.pilgrimage.active = { id: 'p1' }
    state.pilgrimage.activeId = 'p1'
    const dispose = initAppData(() => {})
    await flushPromises()
    state.pilgrimage.load.mockClear()
    state.library.load.mockClear()

    window.dispatchEvent(new Event('online'))
    await flushPromises()

    expect(state.pilgrimage.load).toHaveBeenLastCalledWith(true)
    expect(state.library.load).toHaveBeenLastCalledWith('p1', { fresh: true })
    dispose()
  })

  it('po zdarzeniu online resetuje backoff i ponawia zapisy', async () => {
    state.session.isAuthenticated = true
    const dispose = initAppData(() => {})
    await flushPromises()
    state.queue.resetBackoff.mockClear()
    state.queue.flush.mockClear()

    window.dispatchEvent(new Event('online'))
    await flushPromises()

    expect(state.queue.resetBackoff).toHaveBeenCalled()
    expect(state.queue.flush).toHaveBeenCalled()
    dispose()
  })

  it('zimny start nie blokuje loadAll oczekiwaniem na refreshUser', async () => {
    state.session.isAuthenticated = true
    state.pilgrimage.activeId = 'p1'
    let resolveUser!: (value: { ok: true }) => void
    state.session.refreshUser.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveUser = resolve
        }),
    )

    const dispose = initAppData(() => {})
    await flushPromises()

    expect(state.library.load).toHaveBeenCalledWith('p1')
    resolveUser({ ok: true })
    await flushPromises()
    dispose()
  })

  it('wylogowanie czyści także punkty własne i stan czatu w pamięci', async () => {
    state.session.isAuthenticated = true
    const dispose = initAppData(() => {})
    await flushPromises()
    state.userPoints.clear.mockClear()
    state.chat.resetState.mockClear()

    proxies.session.isAuthenticated = false
    await flushPromises()

    expect(state.userPoints.clear).toHaveBeenCalled()
    expect(state.chat.resetState).toHaveBeenCalled()
    // ADR-0093: następna osoba na urządzeniu nie dziedziczy wyłączonych funkcji grupy.
    expect(state.groupFeatures.clear).toHaveBeenCalled()
    dispose()
  })

  it('zalogowany: odświeża wyłączone funkcje grupy dla aktywnej pielgrzymki (ADR-0093)', async () => {
    state.session.isAuthenticated = true
    state.pilgrimage.activeId = 'p1'
    state.groupFeatures.refresh.mockClear()
    const dispose = initAppData(() => {})
    await flushPromises()

    expect(state.groupFeatures.refresh).toHaveBeenCalledWith('p1')
    dispose()
  })

  it('wybudzenie karty ma 5-sekundowy cooldown dla ponownego odświeżania', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(100_000)
    state.session.isAuthenticated = true
    state.pilgrimage.activeId = 'p1'
    const dispose = initAppData(() => {})
    await flushPromises()
    state.pilgrimage.load.mockClear()

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()

    expect(state.pilgrimage.load).toHaveBeenCalledTimes(1)
    vi.restoreAllMocks()
    dispose()
  })

  it('gość z zapisem registration.submit w kolejce wysyła go po przywróceniu połączenia', async () => {
    state.session.isAuthenticated = false
    state.queue.list.mockResolvedValue([{ id: 'r1', kind: 'registration.submit', state: 'queued' }])
    const dispose = initAppData(() => {})
    await flushPromises()
    state.queue.flush.mockClear()

    window.dispatchEvent(new Event('online'))
    await flushPromises()

    expect(state.queue.flush).toHaveBeenCalled()
    dispose()
  })

  it('wygasły token po dniach/tygodniach uruchamia refresh() i przy trwałym błędzie wylogowuje', async () => {
    state.session.isAuthenticated = true
    state.session.expiresAt = new Date(Date.now() - 3 * 86_400_000).toISOString()
    state.session.refresh.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'unauthorized', message: 'Expired', retryable: false },
    })

    const dispose = initAppData(() => {})
    await flushPromises()

    expect(state.session.refresh).toHaveBeenCalled()
    expect(state.session.logout).toHaveBeenCalled()
    dispose()
  })

  it('trwały błąd refreshUser() (403/404) weryfikuje sesję przez refresh() i wylogowuje przy błędzie', async () => {
    state.session.isAuthenticated = true
    state.session.expiresAt = new Date(Date.now() + 20 * 86_400_000).toISOString()
    state.session.refreshUser.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'server', message: 'Not found', retryable: false },
    })
    state.session.refresh.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'forbidden', message: 'Forbidden', retryable: false },
    })

    const dispose = initAppData(() => {})
    await flushPromises()

    expect(state.session.refresh).toHaveBeenCalled()
    expect(state.session.logout).toHaveBeenCalled()
    dispose()
  })

  it('NEGATYWNY: błąd sieci (retryable: true) podczas odświeżania NIE wylogowuje użytkownika', async () => {
    state.session.isAuthenticated = true
    state.session.expiresAt = new Date(Date.now() - 86_400_000).toISOString()
    state.session.refresh.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'network', message: 'Brak sieci', retryable: true },
    })
    state.session.refreshUser.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'network', message: 'Brak sieci', retryable: true },
    })

    const dispose = initAppData(() => {})
    await flushPromises()

    expect(state.session.logout).not.toHaveBeenCalled()
    dispose()
  })

  it('NEGATYWNY: błąd inny niż unauthorized/forbidden (np. validation) podczas refresh() NIE wylogowuje', async () => {
    state.session.isAuthenticated = true
    state.session.expiresAt = new Date(Date.now() - 86_400_000).toISOString()
    state.session.refresh.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'validation', message: 'Bad payload', retryable: false },
    })

    const dispose = initAppData(() => {})
    await flushPromises()

    expect(state.session.logout).not.toHaveBeenCalled()
    dispose()
  })

  it('wylogowanie usuwa klucz, zgodę i historię asystenta (ADR-0064)', async () => {
    state.session.isAuthenticated = true
    const dispose = initAppData(() => {})
    await flushPromises()
    clearAssistantData.mockClear()

    proxies.session.isAuthenticated = false
    await flushPromises()

    expect(clearAssistantData).toHaveBeenCalledTimes(1)
    dispose()
  })

  it('wylogowanie usuwa klucz OpenRouter synchronicznie, przed importem chunku', async () => {
    state.session.isAuthenticated = true
    const dispose = initAppData(() => {})
    await flushPromises()
    localStorage.setItem('ordynariat:assistant:settings-v1', '{"apiKey":"sk-test"}')

    proxies.session.isAuthenticated = false
    await nextTick()

    expect(localStorage.getItem('ordynariat:assistant:settings-v1')).toBeNull()
    dispose()
  })

  it('demo@admin.pl w funkcji aplikacji (/msza) nie wraca do panelu, ale na /plan tak (ADR-0090)', async () => {
    const replace = vi.fn()
    vi.stubGlobal('location', { pathname: '/msza', hash: '', replace } as unknown as Location)
    try {
      state.session.isAuthenticated = true
      state.session.user = { email: 'demo@admin.pl' }
      const disposeOnFeature = initAppData(() => {})
      await flushPromises()

      expect(state.session.handoffToAdmin).not.toHaveBeenCalled()
      expect(replace).not.toHaveBeenCalled()
      disposeOnFeature()

      vi.stubGlobal('location', { pathname: '/plan', hash: '', replace } as unknown as Location)
      const disposeElsewhere = initAppData(() => {})
      await flushPromises()

      expect(state.session.handoffToAdmin).toHaveBeenCalledTimes(1)
      expect(replace).toHaveBeenCalledWith('/admin/')
      disposeElsewhere()
    } finally {
      state.session.user = null
      vi.unstubAllGlobals()
    }
  })
})
