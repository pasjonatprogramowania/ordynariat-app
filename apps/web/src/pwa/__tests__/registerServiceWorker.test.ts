import { beforeEach, describe, expect, it, vi } from 'vitest'
import { registerSW } from 'virtual:pwa-register'
import {
  PWA_OFFLINE_READY_EVENT,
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
      expect.objectContaining({ immediate: true, onOfflineReady: expect.any(Function) }),
    )
  })

  it('ogłasza zdarzenie gotowości offline po wywołaniu onOfflineReady', async () => {
    await registerServiceWorker(true)
    const options = registerMock.mock.calls[0]?.[0]
    const listener = vi.fn()
    window.addEventListener(PWA_OFFLINE_READY_EVENT, listener)
    try {
      options?.onOfflineReady?.()
      expect(listener).toHaveBeenCalledTimes(1)
    } finally {
      window.removeEventListener(PWA_OFFLINE_READY_EVENT, listener)
    }
  })
})
