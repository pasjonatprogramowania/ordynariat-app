/**
 * Cordova: linki `target="_blank"` do http(s) otwieramy w systemowej
 * przeglądarce przez InAppBrowser `_system`. Android WebView nie obsługuje
 * nowych okien, a systemowa przeglądarka poprawnie otwiera też PDF-y.
 *
 * Linki wewnętrzne (`#/...`) i schematy natywne (`geo:`, `tel:`, `mailto:`)
 * pozostają bez zmian — te ostatnie obsługuje `<allow-intent>` w config.xml.
 */
type CordovaWindow = Window & {
  cordova?: {
    InAppBrowser?: {
      open?: (url: string, target?: string) => unknown
    }
  }
}

let handler: ((event: MouseEvent) => void) | null = null

export const installCordovaLinkHandler = (): void => {
  if (typeof window === 'undefined' || handler) return
  const cordova = (window as CordovaWindow).cordova
  const open = cordova?.InAppBrowser?.open
  if (typeof open !== 'function') return

  handler = (event: MouseEvent): void => {
    const target = event.target
    if (!(target instanceof Element)) return
    const anchor = target.closest('a[href]')
    if (!(anchor instanceof HTMLAnchorElement)) return
    if (anchor.target !== '_blank') return
    if (!/^https?:\/\//i.test(anchor.href)) return
    event.preventDefault()
    open(anchor.href, '_system')
  }
  document.addEventListener('click', handler)
}

/** Tylko testy - usuwa globalny nasłuch. */
export const resetCordovaLinkHandlerForTests = (): void => {
  if (handler) document.removeEventListener('click', handler)
  handler = null
}
