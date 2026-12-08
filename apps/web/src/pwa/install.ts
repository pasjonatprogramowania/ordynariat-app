/**
 * Instalacja PWA (issue #423): detekcja przeglądarki i natywny prompt.
 *
 * `beforeinstallprompt` przychodzi wcześnie, więc nasłuch startuje już
 * w `bootstrap.ts`; widok czyta ten sam stan przez `usePwaInstall`.
 */
import { ref, type Ref } from 'vue'

export type InstallBrowser = 'chrome' | 'firefox' | 'safari'
export type InstallOutcome = 'accepted' | 'dismissed' | 'unavailable'

interface InstallChoice {
  outcome: 'accepted' | 'dismissed'
}

/** Niestandardowe zdarzenie Chromium - nie ma go w typach DOM. */
export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<InstallChoice>
}

/** Minimalny kontrakt `window` - testy podają własny cel zdarzeń. */
export interface InstallTarget extends EventTarget {
  navigator?: { standalone?: boolean; userAgent?: string }
  matchMedia?: (query: string) => { matches: boolean }
}

export interface InstallPrompt {
  canInstall: Ref<boolean>
  installed: Ref<boolean>
  promptInstall: () => Promise<InstallOutcome>
  dispose: () => void
}

/**
 * iOS/iPadOS → Safari (każda przeglądarka używa WebKit i przycisku
 * Udostępnij), Firefox → własna instrukcja, Chromium i nieznane → Chrome.
 */
export const detectInstallBrowser = (
  userAgent: string,
  options: { maxTouchPoints?: number } = {},
): InstallBrowser => {
  const isIos =
    /iPad|iPhone|iPod/.test(userAgent) ||
    // iPadOS 13+ wysyła UA Macintosha; dotyk odróżnia go od Maca.
    (/Macintosh/.test(userAgent) && (options.maxTouchPoints ?? 0) > 1)
  if (isIos) return 'safari'
  if (/Firefox|FxiOS/i.test(userAgent)) return 'firefox'
  if (/Chrome|Chromium|CriOS|Edg|OPR|SamsungBrowser|Brave/i.test(userAgent)) return 'chrome'
  if (/Safari/i.test(userAgent)) return 'safari'
  return 'chrome'
}

/** Tryb zainstalowanej aplikacji: `display-mode` albo iOS `navigator.standalone`. */
export const isStandaloneDisplay = (target: InstallTarget = window): boolean => {
  if (target.navigator?.standalone === true) return true
  return typeof target.matchMedia === 'function' && target.matchMedia('(display-mode: standalone)').matches
}

export const createInstallPrompt = (target: InstallTarget): InstallPrompt => {
  const canInstall = ref(false)
  const installed = ref(isStandaloneDisplay(target))
  let deferred: BeforeInstallPromptEvent | null = null

  const onBeforeInstall = (event: Event): void => {
    event.preventDefault()
    // Zdarzenie Chromium ma `prompt`/`userChoice`, których nie zna typ `Event`.
    deferred = event as BeforeInstallPromptEvent
    canInstall.value = true
  }
  const onInstalled = (): void => {
    deferred = null
    canInstall.value = false
    installed.value = true
  }

  target.addEventListener('beforeinstallprompt', onBeforeInstall)
  target.addEventListener('appinstalled', onInstalled)

  const promptInstall = async (): Promise<InstallOutcome> => {
    if (!deferred) return 'unavailable'
    const event = deferred
    // Zdarzenie jest jednorazowe - drugie kliknięcie nie może go użyć ponownie.
    deferred = null
    canInstall.value = false
    await event.prompt()
    const { outcome } = await event.userChoice
    if (outcome === 'accepted') installed.value = true
    return outcome
  }

  return {
    canInstall,
    installed,
    promptInstall,
    dispose: () => {
      target.removeEventListener('beforeinstallprompt', onBeforeInstall)
      target.removeEventListener('appinstalled', onInstalled)
    },
  }
}

let current: InstallPrompt | null = null

/** Idempotentny start nasłuchu - wołany w `bootstrap.ts` przed montowaniem. */
export const initInstallPrompt = (target: InstallTarget = window): InstallPrompt =>
  (current ??= createInstallPrompt(target))

/** Wspólny stan dla widoku instalacji. */
export const usePwaInstall = (): InstallPrompt => initInstallPrompt()
