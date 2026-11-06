/**
 * Zdarzenia sieci z dwóch źródeł (A-04):
 * - przeglądarka wysyła `online`/`offline` na `window`,
 * - `cordova-plugin-network-information` wysyła je przez
 *   `cordova.fireDocumentEvent`, czyli na `document` i bez bąbelkowania.
 *
 * Jeden mostek zamiast listenerów `window` w każdym komponencie.
 */
export type NetworkStatusEvent = 'online' | 'offline'
export type NetworkStatusListener = (status: NetworkStatusEvent) => void

export const subscribeNetworkStatus = (listener: NetworkStatusListener): (() => void) => {
  const onOnline = (): void => listener('online')
  const onOffline = (): void => listener('offline')

  document.addEventListener('online', onOnline)
  document.addEventListener('offline', onOffline)
  window.addEventListener('online', onOnline)
  window.addEventListener('offline', onOffline)

  return () => {
    document.removeEventListener('online', onOnline)
    document.removeEventListener('offline', onOffline)
    window.removeEventListener('online', onOnline)
    window.removeEventListener('offline', onOffline)
  }
}
