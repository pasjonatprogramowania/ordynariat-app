/**
 * Mostek powiadomień FCM dla APK Cordova (ADR-0040).
 *
 * W APK nie ma service workera, więc Web Push nie działa (ADR-0032 § 7).
 * Gdy build mobilny zawiera plugin `@havesource/cordova-plugin-push`,
 * mostek inicjuje go po `deviceready` i przekazuje token FCM wołającemu
 * przez `onToken`. Tokenu NIE wysyłamy do `push_subscriptions` — kolekcja
 * nie ma pola na token FCM (tylko endpoint/p256dh/auth), a wysyłka FCM
 * po stronie serwera to osobna praca.
 * Bez pluginu (przeglądarka, PWA) mostek nie robi nic.
 */
import { isCordovaApp } from '@ordynariat/shared/cordova/files'

export interface CordovaPushCallbacks {
  onToken?: (registrationId: string) => void
  onNotification?: (data: unknown) => void
  onError?: (message: string) => void
}

interface PushInstance {
  on: (event: 'registration' | 'notification' | 'error', callback: (data: unknown) => void) => void
}

interface PushNotificationGlobal {
  init: (options: { android: Record<string, unknown>; ios: Record<string, unknown> }) => PushInstance
}

type PushWindow = Window & { PushNotification?: PushNotificationGlobal }

const getPushPlugin = (): PushNotificationGlobal | undefined => {
  if (typeof window === 'undefined') return undefined
  if (!isCordovaApp()) return undefined
  const plugin = (window as PushWindow).PushNotification
  return typeof plugin?.init === 'function' ? plugin : undefined
}

/** Czy natywny push jest dostępny (APK z zainstalowanym pluginem). */
export const isCordovaPushAvailable = (): boolean => getPushPlugin() !== undefined

const readRegistrationId = (data: unknown): string | undefined => {
  if (typeof data !== 'object' || data === null) return undefined
  const id = (data as { registrationId?: unknown }).registrationId
  return typeof id === 'string' && id.length > 0 ? id : undefined
}

const readErrorMessage = (data: unknown): string => {
  if (data instanceof Error) return data.message
  if (typeof data === 'string') return data
  return 'Nieznany błąd powiadomień.'
}

/**
 * Woła `PushNotification.init` i podpina zdarzenia. Zwraca false bez pluginu.
 * Wywoływać dopiero po `deviceready` (albo przez `setupCordovaPush`).
 */
export const initCordovaPush = (callbacks: CordovaPushCallbacks = {}): boolean => {
  const plugin = getPushPlugin()
  if (!plugin) return false
  const push = plugin.init({ android: {}, ios: {} })
  push.on('registration', (data) => {
    const id = readRegistrationId(data)
    if (id) callbacks.onToken?.(id)
  })
  push.on('notification', (data) => callbacks.onNotification?.(data))
  push.on('error', (data) => callbacks.onError?.(readErrorMessage(data)))
  return true
}

/** Rejestruje start mostka na `deviceready` (jednorazowo). */
export const setupCordovaPush = (callbacks: CordovaPushCallbacks = {}): void => {
  if (typeof document === 'undefined') return
  document.addEventListener('deviceready', () => initCordovaPush(callbacks), { once: true })
}
