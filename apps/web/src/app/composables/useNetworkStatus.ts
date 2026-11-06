/**
 * Stan połączenia z siecią (P-07).
 *
 * `navigator.onLine` kłamie przy captive portal, więc stan jest korygowany
 * realnym wynikiem żądań (`reportNetworkFailure` / `reportNetworkSuccess`).
 * Brak sieci to informacja, nie błąd - kompozycja nie blokuje interfejsu.
 */
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { useQuasar } from 'quasar'
import { subscribeNetworkStatus, type NetworkStatusEvent } from '@/app/networkEvents'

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
  let unsubscribe: (() => void) | null = null

  // Zdarzenie z Cordovy niesie stan wprost - `navigator.onLine` bywa wtedy
  // nieaktualny, więc nie polegamy na samym odczycie.
  const update = (status?: NetworkStatusEvent): void => {
    isOnline.value = status ? status === 'online' : readOnline()
    lastCheckAt.value = new Date().toISOString()
  }

  const onDeviceReady = (): void => update()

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
    unsubscribe = subscribeNetworkStatus(update)
    // `navigator.connection.type` istnieje dopiero po wczytaniu pluginów.
    document.addEventListener('deviceready', onDeviceReady, { once: true })
  })
  onUnmounted(() => {
    unsubscribe?.()
    unsubscribe = null
    document.removeEventListener('deviceready', onDeviceReady)
  })

  return { isOnline, lastCheckAt, reportNetworkFailure, reportNetworkSuccess }
}
