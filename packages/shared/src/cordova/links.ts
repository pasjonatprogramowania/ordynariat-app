/**
 * Cordova: linki `target="_blank"` do http(s) otwieramy w systemowej
 * przeglądarce przez InAppBrowser `_system`. Android WebView nie obsługuje
 * nowych okien, a systemowa przeglądarka poprawnie otwiera też PDF-y.
 *
 * W APK aplikacja działa pod `http://localhost` (`scheme`/`hostname`
 * w `config.xml`), więc linki wewnętrzne (ten sam origin, np. `/documents/...`)
 * i schematy natywne (`geo:`, `tel:`, `mailto:`) pozostają bez zmian — lokalne
 * zasoby otwiera natywny mostek (A-01), a schematy `<allow-intent>`.
 *
 * Namespace `cordova.InAppBrowser` pojawia się dopiero po asynchronicznym
 * wczytaniu `cordova_plugins.js`, więc pluginu szukamy przy kliknięciu, a nie
 * przy instalacji. Handler instaluje się natychmiast i ponownie po
 * `deviceready`; brak pluginu nigdy nie jest traktowany jako stan trwały.
 */
type CordovaWindow = Window & {
  cordova?: {
    InAppBrowser?: {
      open?: (url: string, target?: string) => unknown
    }
  }
}

type OpenExternal = (url: string, target?: string) => unknown

let handler: ((event: MouseEvent) => void) | null = null
let deviceReadyBound = false

const getOpen = (): OpenExternal | null => {
  if (typeof window === 'undefined') return null
  const open = (window as CordovaWindow).cordova?.InAppBrowser?.open
  return typeof open === 'function' ? open : null
}

const isExternalHttp = (anchor: HTMLAnchorElement): boolean => {
  if (anchor.target !== '_blank' || typeof window === 'undefined') return false
  let url: URL
  try {
    url = new URL(anchor.href)
  } catch {
    return false
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  // Ten sam origin w APK to lokalny plik (np. /documents/...). Systemowa
  // przeglądarka nie ma do niego dostępu — nie wolno kierować go do _system.
  return url.origin !== window.location.origin
}

const onClick = (event: MouseEvent): void => {
  const target = event.target
  if (!(target instanceof Element)) return
  const anchor = target.closest('a[href]')
  if (!(anchor instanceof HTMLAnchorElement)) return
  if (!isExternalHttp(anchor)) return
  const open = getOpen()
  if (!open) return
  event.preventDefault()
  open(anchor.href, '_system')
}

/** Idempotentne: pierwszy klik działa też, gdy plugin dojdzie później. */
const attach = (): void => {
  if (handler || typeof document === 'undefined') return
  handler = onClick
  document.addEventListener('click', handler)
}

export const installCordovaLinkHandler = (): void => {
  if (typeof document === 'undefined') return
  if (!deviceReadyBound) {
    deviceReadyBound = true
    document.addEventListener('deviceready', attach, { once: true })
  }
  // Natychmiastowa próba: `deviceready` mogło już minąć albo cordova.js
  // jeszcze się nie wykonał — attach jest tani i idempotentny.
  attach()
}

/** Tylko testy - usuwa globalny nasłuch. */
export const resetCordovaLinkHandlerForTests = (): void => {
  if (handler) document.removeEventListener('click', handler)
  if (deviceReadyBound) document.removeEventListener('deviceready', attach)
  handler = null
  deviceReadyBound = false
}
