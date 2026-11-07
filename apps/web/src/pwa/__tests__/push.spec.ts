/**
 * Testy logiki Web Push po stronie przeglądarki (E5, C-03).
 * Bez sieci: `serviceWorker`, `PushManager`, `Notification` i store są atrapami.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ok } from '@ordynariat/shared'
import { useSessionStore } from '@/stores/session'
import {
  SERVICE_WORKER_READY_TIMEOUT_MS,
  getPushPermissionState,
  isIosWithoutStandalone,
  isPushSupported,
  subscribeToPush,
  unsubscribeFromPush,
  urlBase64ToUint8Array,
} from '../push'

vi.mock('@/stores/session', () => ({ useSessionStore: vi.fn() }))

const mockUseSessionStore = vi.mocked(useSessionStore)

const endpoint = 'https://push.example.org/subskrypcja-1'

const makeSubscription = () => ({
  endpoint,
  toJSON: () => ({ keys: { p256dh: 'cDI1NmRo', auth: 'YXV0aA' } }),
  unsubscribe: vi.fn(async () => true),
})

const makePushManager = (subscription: ReturnType<typeof makeSubscription> | null = null) => ({
  subscribe: vi.fn(async () => makeSubscription()),
  getSubscription: vi.fn(async () => subscription),
})

const installBrowser = (options: {
  permission?: NotificationPermission
  pushManager?: ReturnType<typeof makePushManager> | null
  userAgent?: string
}) => {
  const pushManager = options.pushManager ?? makePushManager()
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { ready: Promise.resolve({ pushManager }) },
  })
  ;(window as unknown as Record<string, unknown>).PushManager = function PushManager() {}
  ;(globalThis as unknown as Record<string, unknown>).PushManager = (
    window as unknown as Record<string, unknown>
  ).PushManager
  const requestPermission = vi.fn(async () => options.permission ?? 'granted')
  const notification = { permission: options.permission ?? 'granted', requestPermission }
  ;(window as unknown as Record<string, unknown>).Notification = notification
  ;(globalThis as unknown as Record<string, unknown>).Notification = notification
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    value: options.userAgent ?? 'Mozilla/5.0 (Linux; Android 14)',
  })
  return { pushManager, requestPermission }
}

const installRepos = () => {
  const upsert = vi.fn(async () => ok({ id: 'sub-1' } as never))
  const removeByEndpoint = vi.fn(async () => ok(undefined))
  mockUseSessionStore.mockReturnValue({
    loadRepos: async () => ({ pushSubscriptions: { upsert, removeByEndpoint } }),
  } as unknown as ReturnType<typeof useSessionStore>)
  return { upsert, removeByEndpoint }
}

describe('push', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('VITE_VAPID_PUBLIC_KEY', 'dGVzdGtleQ')
  })

  it('urlBase64ToUint8Array dekoduje klucz VAPID (base64url)', () => {
    expect(Array.from(urlBase64ToUint8Array('dGVzdA'))).toEqual([116, 101, 115, 116])
  })

  it('subscribeToPush woła subscribe z userVisibleOnly i zapisuje dokładnie raz', async () => {
    const { pushManager, requestPermission } = installBrowser({ permission: 'granted' })
    const { upsert } = installRepos()

    const result = await subscribeToPush({
      pilgrimageId: 'pielgrzymka-1',
      userId: 'uzytkownik-1',
      consentVersion: '2026-01',
    })

    expect(requestPermission).toHaveBeenCalledTimes(1)
    expect(pushManager.subscribe).toHaveBeenCalledTimes(1)
    expect(pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: expect.any(Uint8Array),
    })
    expect(upsert).toHaveBeenCalledTimes(1)
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        user: 'uzytkownik-1',
        pilgrimage: 'pielgrzymka-1',
        endpoint,
        p256dh: 'cDI1NmRo',
        auth: 'YXV0aA',
        consentVersion: '2026-01',
        consentAt: expect.any(String),
      }),
    )
    expect(result.ok).toBe(true)
  })

  it('NEGATYWNY: odmowa zgody nie woła subscribe i zwraca forbidden', async () => {
    const { pushManager, requestPermission } = installBrowser({ permission: 'denied' })
    const { upsert } = installRepos()

    const result = await subscribeToPush({
      pilgrimageId: 'pielgrzymka-1',
      userId: 'uzytkownik-1',
      consentVersion: '2026-01',
    })

    expect(requestPermission).toHaveBeenCalledTimes(1)
    expect(pushManager.subscribe).not.toHaveBeenCalled()
    expect(upsert).not.toHaveBeenCalled()
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.kind).toBe('forbidden')
  })

  it('NEGATYWNY: brak decyzji (default) też traktuje jak brak zgody', async () => {
    const { pushManager } = installBrowser({ permission: 'default' })
    const { upsert } = installRepos()

    const result = await subscribeToPush({
      pilgrimageId: 'pielgrzymka-1',
      userId: 'uzytkownik-1',
      consentVersion: '2026-01',
    })

    expect(pushManager.subscribe).not.toHaveBeenCalled()
    expect(upsert).not.toHaveBeenCalled()
    expect(result.ok).toBe(false)
  })

  it('NEGATYWNY: brak klucza VAPID zwraca błąd konfiguracji bez pytania o zgodę', async () => {
    vi.stubEnv('VITE_VAPID_PUBLIC_KEY', '')
    const { requestPermission } = installBrowser({ permission: 'granted' })
    installRepos()

    const result = await subscribeToPush({
      pilgrimageId: 'pielgrzymka-1',
      userId: 'uzytkownik-1',
      consentVersion: '2026-01',
    })

    expect(requestPermission).not.toHaveBeenCalled()
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.kind).toBe('server')
  })

  it('unsubscribeFromPush usuwa rekord i wyrejestrowuje subskrypcję', async () => {
    const subscription = makeSubscription()
    const { pushManager } = installBrowser({ pushManager: makePushManager(subscription) })
    ;(pushManager.getSubscription as ReturnType<typeof vi.fn>).mockResolvedValue(subscription)
    const { removeByEndpoint } = installRepos()

    const result = await unsubscribeFromPush()

    expect(result.ok).toBe(true)
    expect(removeByEndpoint).toHaveBeenCalledTimes(1)
    expect(removeByEndpoint).toHaveBeenCalledWith(endpoint)
    expect(subscription.unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('unsubscribeFromPush bez subskrypcji kończy się sukcesem i nic nie robi', async () => {
    installBrowser({ pushManager: makePushManager(null) })
    const { removeByEndpoint } = installRepos()

    const result = await unsubscribeFromPush()

    expect(result.ok).toBe(true)
    expect(removeByEndpoint).not.toHaveBeenCalled()
  })

  it('NEGATYWNY: brak PushManager - niewspierane, żadna funkcja nie rzuca', async () => {
    delete (window as unknown as Record<string, unknown>).PushManager
    delete (globalThis as unknown as Record<string, unknown>).PushManager
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: undefined })
    installRepos()

    expect(isPushSupported()).toBe(false)
    expect(getPushPermissionState()).toBeDefined()

    await expect(
      subscribeToPush({ pilgrimageId: 'p', userId: 'u', consentVersion: '2026-01' }),
    ).resolves.toMatchObject({ ok: false })
    await expect(unsubscribeFromPush()).resolves.toMatchObject({ ok: true })
  })

  it('NEGATYWNY: Cordova nie wspiera push, nawet gdy WebView ma PushManager', async () => {
    installBrowser({ permission: 'granted' })
    installRepos()
    ;(window as unknown as Record<string, unknown>).cordova = {}

    expect(isPushSupported()).toBe(false)
    await expect(
      subscribeToPush({ pilgrimageId: 'p', userId: 'u', consentVersion: '2026-01' }),
    ).resolves.toMatchObject({ ok: false })

    delete (window as unknown as Record<string, unknown>).cordova
  })

  it('NEGATYWNY: brak gotowego service workera kończy subscribe po timeout', async () => {
    vi.useFakeTimers()
    try {
      installBrowser({ permission: 'granted' })
      installRepos()
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: { ready: new Promise<never>(() => {}) },
      })

      const pending = subscribeToPush({
        pilgrimageId: 'p',
        userId: 'u',
        consentVersion: '2026-01',
      })
      await vi.advanceTimersByTimeAsync(SERVICE_WORKER_READY_TIMEOUT_MS)
      const result = await pending

      expect(result.ok).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('NEGATYWNY: brak gotowego SW nie blokuje wyłączania powiadomień', async () => {
    vi.useFakeTimers()
    try {
      installBrowser({ permission: 'granted' })
      const { removeByEndpoint } = installRepos()
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: { ready: new Promise<never>(() => {}) },
      })

      const pending = unsubscribeFromPush()
      await vi.advanceTimersByTimeAsync(SERVICE_WORKER_READY_TIMEOUT_MS)
      const result = await pending

      expect(result.ok).toBe(true)
      expect(removeByEndpoint).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('w Cordovie (brak PushManager) isPushSupported() zwraca false', () => {
    installBrowser({})
    ;(window as unknown as Record<string, unknown>).cordova = { platformId: 'android' }
    delete (window as unknown as Record<string, unknown>).PushManager
    delete (globalThis as unknown as Record<string, unknown>).PushManager

    expect(isPushSupported()).toBe(false)
    delete (window as unknown as Record<string, unknown>).cordova
  })

  it('iOS bez standalone wykrywa ograniczenie, standalone przechodzi', () => {
    installBrowser({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' })
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => ({ matches: false })),
    })

    expect(isIosWithoutStandalone()).toBe(true)
    expect(getPushPermissionState()).not.toBe('unsupported')
  })

  it('iPadOS z desktopowym UA wykrywa iOS przez wstrzykniętą platformę', () => {
    const desktopUa =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15'
    installBrowser({ userAgent: desktopUa })
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => ({ matches: false })),
    })

    // Sam desktopowy UA bez platformy to nie iOS (regex nie łapie "Macintosh").
    expect(isIosWithoutStandalone({ userAgent: desktopUa })).toBe(false)
    // Wstrzyknięta platforma Quasara naprawia detekcję iPadOS.
    expect(isIosWithoutStandalone({ platform: { ios: true }, userAgent: desktopUa })).toBe(true)
  })
})
