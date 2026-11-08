/**
 * Mostek FCM dla APK Cordova (ADR-0040): deviceready -> init pluginu.
 * Bez pluginu (przeglądarka, PWA) mostek nie robi nic i niczego nie wysyła.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { initCordovaPush, isCordovaPushAvailable, setupCordovaPush } from '../cordovaPush'

type MutableWindow = Window & {
  cordova?: unknown
  PushNotification?: { init: (...args: Array<unknown>) => FakePush }
}

interface FakePush {
  handlers: Record<string, (data: unknown) => void>
  on: (event: string, callback: (data: unknown) => void) => void
  initOptions: Array<unknown>
}

const makeFakePush = (): FakePush => {
  const handlers: Record<string, (data: unknown) => void> = {}
  return {
    handlers,
    initOptions: [],
    on: (event, callback) => {
      handlers[event] = callback
    },
  }
}

const setCordova = (value: unknown): void => {
  if (typeof value === 'undefined') {
    delete (window as MutableWindow).cordova
  } else {
    ;(window as MutableWindow).cordova = value
  }
}

const setPlugin = (push: FakePush | undefined, init: (...args: Array<unknown>) => void): void => {
  if (!push) {
    delete (window as MutableWindow).PushNotification
    return
  }
  ;(window as MutableWindow).PushNotification = {
    init: (...args: Array<unknown>) => {
      init(...args)
      push.initOptions = args
      return push
    },
  }
}

beforeEach(() => {
  setCordova(undefined)
  setPlugin(undefined, vi.fn())
})

/** Wywołuje zarejestrowany handler pluginu; rzuca gdy go nie ma (test ma failować, nie milczeć). */
const fire = (push: FakePush, event: string, data: unknown): void => {
  const handler = push.handlers[event]
  if (!handler) throw new Error(`brak handlera ${event}`)
  handler(data)
}

describe('cordovaPush', () => {
  it('poza Cordovą push jest niedostępny i init zwraca false', () => {
    const init = vi.fn()
    setPlugin(makeFakePush(), init)
    expect(isCordovaPushAvailable()).toBe(false)
    expect(initCordovaPush({})).toBe(false)
    expect(init).not.toHaveBeenCalled()
  })

  it('w Cordovie bez pluginu nic nie robi (bezpieczny fallback)', () => {
    setCordova({})
    expect(isCordovaPushAvailable()).toBe(false)
    expect(initCordovaPush({ onToken: () => vi.fn()() })).toBe(false)
  })

  it('deviceready inicjuje plugin z opcjami android+ios', () => {
    setCordova({})
    const push = makeFakePush()
    const init = vi.fn()
    setPlugin(push, init)
    expect(isCordovaPushAvailable()).toBe(true)
    setupCordovaPush({})
    expect(init).not.toHaveBeenCalled()
    document.dispatchEvent(new Event('deviceready'))
    expect(init).toHaveBeenCalledTimes(1)
    expect(push.initOptions).toEqual([{ android: {}, ios: {} }])
  })

  it('rejestracja przekazuje token FCM do onToken', () => {
    setCordova({})
    const push = makeFakePush()
    setPlugin(push, vi.fn())
    const onToken = vi.fn()
    setupCordovaPush({ onToken })
    document.dispatchEvent(new Event('deviceready'))
    fire(push, 'registration', { registrationId: 'fcm-token-1' })
    expect(onToken).toHaveBeenCalledWith('fcm-token-1')
  })

  it('pusta rejestracja nie woła onToken (negatywny)', () => {
    setCordova({})
    const push = makeFakePush()
    setPlugin(push, vi.fn())
    const onToken = vi.fn()
    setupCordovaPush({ onToken })
    document.dispatchEvent(new Event('deviceready'))
    fire(push, 'registration', {})
    fire(push, 'registration', { registrationId: '' })
    fire(push, 'registration', null)
    expect(onToken).not.toHaveBeenCalled()
  })

  it('powiadomienie i błąd trafiają do callbacków', () => {
    setCordova({})
    const push = makeFakePush()
    setPlugin(push, vi.fn())
    const onNotification = vi.fn()
    const onError = vi.fn()
    setupCordovaPush({ onNotification, onError })
    document.dispatchEvent(new Event('deviceready'))
    fire(push, 'notification', { title: 'Zmiana planu' })
    fire(push, 'error', new Error('FCM padło'))
    expect(onNotification).toHaveBeenCalledWith({ title: 'Zmiana planu' })
    expect(onError).toHaveBeenCalledWith('FCM padło')
  })
})
