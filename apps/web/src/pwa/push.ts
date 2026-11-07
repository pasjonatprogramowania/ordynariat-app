/**
 * Web Push po stronie przeglądarki (E5, C-03, ADR-0012).
 *
 * Zgoda jest wyrażana wyłącznie gestem użytkownika (przełącznik w ustawieniach),
 * nigdy przy starcie aplikacji. Wszystkie błędy wracają jako `Result`,
 * UI nigdy nie dostaje wyjątku.
 */
import { toAppError } from '@ordynariat/api-client'
import type { PushSubscription, Result } from '@ordynariat/shared'
import { fail, ok } from '@ordynariat/shared'
import { isCordovaApp } from '@ordynariat/shared/cordova/files'
import { Platform } from 'quasar'
import { useSessionStore } from '@/stores/session'

/** Wersja tekstu zgody zapisywana przy włączeniu powiadomień (ADR-0012 § 3). */
export const PUSH_CONSENT_VERSION = '2026-01'

/** Ile czekamy na gotowość service workera, zanim uznamy push za niedostępny. */
export const SERVICE_WORKER_READY_TIMEOUT_MS = 5000

export interface SubscribeToPushInput {
  pilgrimageId: string
  userId: string
  consentVersion: string
  userAgent?: string
}

/** Czy przeglądarka w ogóle potrafi przyjmować push (ADR-0012 § 7, ADR-0032). */
export const isPushSupported = (): boolean => {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return false
  // Cordova nie rejestruje service workera (ADR-0032 § 7) - push webowy
  // w APK jest martwy, nawet jeśli WebView wystawia PushManager.
  if (isCordovaApp()) return false
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

/** `navigator.serviceWorker.ready` nigdy nie czeka w nieskończoność. */
const waitForServiceWorker = async (): Promise<ServiceWorkerRegistration | null> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), SERVICE_WORKER_READY_TIMEOUT_MS)
      }),
    ])
  } catch {
    return null
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** Stan zgody systemowej albo `'unsupported'` gdy brak API powiadomień. */
export const getPushPermissionState = (): NotificationPermission | 'unsupported' => {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return 'unsupported'
  if (!('Notification' in window)) return 'unsupported'
  return Notification.permission
}

/** Klucz publiczny VAPID (base64url) na klucz Diffiego-Hellmana dla `subscribe`. */
export const urlBase64ToUint8Array = (base64: string): Uint8Array<ArrayBuffer> => {
  const normalized = base64.replace(/-/g, '+').replace(/_/g, '/')
  const padding = '='.repeat((4 - (normalized.length % 4)) % 4)
  const raw = atob(normalized + padding)
  const output = new Uint8Array(new ArrayBuffer(raw.length))
  for (let index = 0; index < raw.length; index += 1) {
    output[index] = raw.charCodeAt(index)
  }
  return output
}

/**
 * Zapis na powiadomienia: prośba o zgodę (dopiero tutaj), subskrypcja push
 * i zapis w `push_subscriptions` (upsert po `endpoint`).
 */
export const subscribeToPush = async (input: SubscribeToPushInput): Promise<Result<PushSubscription>> => {
  try {
    if (!isPushSupported()) {
      return fail({
        kind: 'forbidden',
        message: 'Ta przeglądarka nie obsługuje powiadomień push.',
        retryable: false,
      })
    }
    // Najpierw konfiguracja: bez klucza VAPID nie ma sensu prosić o zgodę
    // systemową, bo subskrypcji i tak nie da się utworzyć.
    const vapidKey = import.meta.env.VITE_VAPID_PUBLIC_KEY
    if (!vapidKey) {
      return fail({
        kind: 'server',
        message: 'Powiadomienia push są niedostępne (brak konfiguracji).',
        retryable: false,
      })
    }
    const permission = await Notification.requestPermission()
    if (permission !== 'granted') {
      return fail({
        kind: 'forbidden',
        message:
          permission === 'denied'
            ? 'Powiadomienia są zablokowane w ustawieniach przeglądarki.'
            : 'Powiadomienia wymagają zgody.',
        retryable: false,
      })
    }
    const registration = await waitForServiceWorker()
    if (!registration) {
      return fail({
        kind: 'server',
        message: 'Usługa powiadomień nie jest gotowa. Spróbuj ponownie.',
        retryable: true,
      })
    }
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidKey),
    })
    const keys = subscription.toJSON().keys
    if (!keys?.p256dh || !keys?.auth) {
      return fail({
        kind: 'server',
        message: 'Nie udało się odczytać kluczy subskrypcji. Spróbuj ponownie.',
        retryable: false,
      })
    }
    const repos = await useSessionStore().loadRepos()
    return await repos.pushSubscriptions.upsert({
      user: input.userId,
      pilgrimage: input.pilgrimageId,
      endpoint: subscription.endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
      userAgent: input.userAgent ?? navigator.userAgent,
      consentVersion: input.consentVersion,
      consentAt: new Date().toISOString(),
    })
  } catch (error) {
    return fail(toAppError(error))
  }
}

/**
 * Wycofanie zgody: usunięcie rekordu z bazy i wyrejestrowanie w przeglądarce.
 * Bez subskrypcji kończy się sukcesem (nie ma czego usuwać).
 */
export const unsubscribeFromPush = async (): Promise<Result<void>> => {
  try {
    if (!isPushSupported()) return ok(undefined)
    const registration = await waitForServiceWorker()
    // Brak gotowego SW: nie ma subskrypcji do wyrejestrowania, a UI nie może czekać.
    if (!registration) return ok(undefined)
    const subscription = await registration.pushManager.getSubscription()
    if (!subscription) return ok(undefined)
    const repos = await useSessionStore().loadRepos()
    const removed = await repos.pushSubscriptions.removeByEndpoint(subscription.endpoint)
    if (!removed.ok) return removed
    await subscription.unsubscribe()
    return ok(undefined)
  } catch (error) {
    return fail(toAppError(error))
  }
}

/**
 * iOS bez trybu standalone (Safari albo PWA nie dodana do ekranu głównego) -
 * tam Web Push nie działa (ADR-0012 § 7, ADR-0005). W tym stanie NIE WOLNO
 * wołać `Notification.requestPermission()`.
 *
 * Detekcja: `Platform.is.ios` z Quasara (wykrywa też iPadOS z desktopowym
 * UA "Macintosh"), z fallbackiem na regex UA. Wstrzyknięty `platform`
 * służy testom.
 */
export const isIosWithoutStandalone = (
  opts: { platform?: { ios?: boolean }; userAgent?: string } = {},
): boolean => {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return false
  const userAgent = opts.userAgent ?? navigator.userAgent ?? ''
  // OR: Quasar wykrywa iPadOS z desktopowym UA, regex kryje stare wołania
  // bez wstrzykniętej platformy (np. istniejące testy z UA iPhone'a).
  const isIosDevice =
    opts.platform?.ios === true || Platform.is?.ios === true || /iPad|iPhone|iPod/.test(userAgent)
  if (!isIosDevice) return false
  if ((navigator as Navigator & { standalone?: boolean }).standalone === true) return false
  if (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches) {
    return false
  }
  return true
}
