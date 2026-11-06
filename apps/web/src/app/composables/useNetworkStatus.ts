/**
 * Stan połączenia z siecią (P-07).
 *
 * `navigator.onLine` kłamie przy captive portal, więc stan jest korygowany
 * realnym wynikiem żądań (`reportNetworkFailure` / `reportNetworkSuccess`).
 * Brak sieci to informacja, nie błąd - kompozycja nie blokuje interfejsu.
 */
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { useQuasar } from 'quasar'

/** Cordova network-information dopisuje `type` do `navigator.connection`. */
type CordovaConnection = { readonly type?: string }
type NavigatorWithConnection = Navigator & { readonly connection?: CordovaConnection }

const cordovaOnline = (): boolean | null => {
  if (typeof navigator === 'undefined') return null
  const connection = (navigator as NavigatorWithConnection).connection
  if (typeof connection?.type !== 'string') return null
  // Plugin zwraca `none` bez sieci; każdy inny typ (wifi, 4g, unknown) to online.
  return connection.type !== 'none'
}

export const useNetworkStatus = () => {
  const network = useQuasar()?.network
  const readOnline = (): boolean => {
    const fromCordova = cordovaOnline()
    if (fromCordova !== null) return fromCordova
    if (typeof navigator === 'undefined') return true
    return network?.online ?? navigator.onLine
  }
  const isOnline = ref(readOnline())
  const lastCheckAt = ref(new Date().toISOString())

  const update = (): void => {
    isOnline.value = readOnline()
    lastCheckAt.value = new Date().toISOString()
  }

  const reportNetworkFailure = (): void => {
    isOnline.value = false
    lastCheckAt.value = new Date().toISOString()
  }

  const reportNetworkSuccess = (): void => {
    isOnline.value = true
    lastCheckAt.value = new Date().toISOString()
  }

  // App Network (Quasar) jest źródłem prawdy; sondy żądań korygują captive portal.
  watch(
    () => network?.online,
    (value) => {
      if (typeof value === 'boolean') isOnline.value = value
    },
  )

  onMounted(() => {
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    // Plugin Cordovy wysyła zdarzenia na `document`, bez bąbelkowania do window.
    document.addEventListener('online', update)
    document.addEventListener('offline', update)
    // `navigator.connection.type` istnieje dopiero po wczytaniu pluginów.
    document.addEventListener('deviceready', update, { once: true })
  })
  onUnmounted(() => {
    window.removeEventListener('online', update)
    window.removeEventListener('offline', update)
    document.removeEventListener('online', update)
    document.removeEventListener('offline', update)
    document.removeEventListener('deviceready', update)
  })

  return { isOnline, lastCheckAt, reportNetworkFailure, reportNetworkSuccess }
}
