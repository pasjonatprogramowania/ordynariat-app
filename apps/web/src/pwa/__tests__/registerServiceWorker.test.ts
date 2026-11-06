import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerSW } from 'virtual:pwa-register'
import {
  applyServiceWorkerUpdate,
  checkForServiceWorkerUpdate,
  registerServiceWorker,
  resetServiceWorkerForTests,
} from '../registerServiceWorker'

const registerMock = vi.mocked(registerSW)

describe('registerServiceWorker', () => {
  beforeEach(() => {
    registerMock.mockClear()
    resetServiceWorkerForTests()
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { register: vi.fn(async () => ({ update: vi.fn() })) },
    })
  })

  it('w trybie deweloperskim nie rejestruje service workera', async () => {
    await registerServiceWorker(false)

    expect(registerMock).not.toHaveBeenCalled()
  })

  it('w Cordovie nie rejestruje service workera', async () => {
    ;(window as unknown as Record<string, unknown>).cordova = {}
    try {
      await registerServiceWorker(true)
    } finally {
      delete (window as unknown as Record<string, unknown>).cordova
    }

    expect(registerMock).not.toHaveBeenCalled()
  })

  it('w buildzie produkcyjnym rejestruje service worker dokładnie raz', async () => {
    await registerServiceWorker(true)
    await registerServiceWorker(true)

    expect(registerMock).toHaveBeenCalledTimes(1)
    expect(registerMock).toHaveBeenCalledWith(
      expect.objectContaining({ immediate: true, onNeedRefresh: expect.any(Function) }),
    )
  })

  it('aktualizacja przeładowuje stronę dopiero po decyzji użytkownika', async () => {
    await registerServiceWorker(true)
    const updateServiceWorker = registerMock.mock.results[0]?.value
    expect(typeof updateServiceWorker).toBe('function')

    await applyServiceWorkerUpdate()

    expect(updateServiceWorker).toHaveBeenCalledWith(true)
  })

  it('ręczne sprawdzenie aktualizacji nie przeładowuje strony', async () => {
    const update = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { register: vi.fn(async () => ({ update })) },
    })

    await registerServiceWorker(true)
    const registration = await navigator.serviceWorker.register('/sw.js')
    const options = registerMock.mock.calls[0]?.[0]
    options?.onRegisteredSW?.('/sw.js', registration)

    await checkForServiceWorkerUpdate()

    expect(update).toHaveBeenCalledTimes(1)
  })
})
