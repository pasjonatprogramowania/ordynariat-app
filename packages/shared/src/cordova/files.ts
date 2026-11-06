/**
 * Cordova: pliki poza WebView.
 *
 * Główny WebView Cordovy nie ma `DownloadListener` (jest tylko w InAppBrowser),
 * więc `<a download>` i `blob:` kończą się cicho — bez pliku i bez błędu.
 * Repozytorium nie ma pluginu File/Share, dlatego ten moduł jest jedynym
 * interfejsem zapisu: próbuje systemowego arkusza udostępniania (Web Share
 * API), a wołający pokazuje komunikat, gdy platforma go nie wspiera.
 * Nie wolno twierdzić, że plik zapisano, gdy wynikiem nie jest `shared`.
 */
type CordovaWindow = Window & { cordova?: unknown }

/** Czy strona działa w Android WebView (Cordova). */
export const isCordovaApp = (): boolean => {
  if (typeof window === 'undefined') return false
  const cordova = (window as CordovaWindow).cordova
  return typeof cordova === 'object' && cordova !== null
}

export type ShareFileResult = 'shared' | 'cancelled' | 'unsupported' | 'failed'

type ShareNavigator = Navigator & {
  canShare?: (data?: ShareData) => boolean
  share?: (data?: ShareData) => Promise<void>
}

/**
 * Udostępnia plik systemowym arkuszem. `shared` dopiero po rozwiązaniu
 * `navigator.share` — czyli po wyborze celu przez użytkownika.
 */
export const shareFile = async (filename: string, blob: Blob): Promise<ShareFileResult> => {
  if (typeof navigator === 'undefined') return 'unsupported'
  const nav = navigator as ShareNavigator
  if (typeof nav.share !== 'function' || typeof nav.canShare !== 'function') return 'unsupported'

  let file: File
  try {
    file = new File([blob], filename, { type: blob.type || 'application/octet-stream' })
  } catch {
    return 'unsupported'
  }

  try {
    if (!nav.canShare.call(navigator, { files: [file] })) return 'unsupported'
    await nav.share.call(navigator, { files: [file] })
    return 'shared'
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled'
    return 'failed'
  }
}
