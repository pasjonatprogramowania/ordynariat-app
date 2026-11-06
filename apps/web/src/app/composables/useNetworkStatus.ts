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

export const useNetworkStatus = () => {
  const network = useQuasar()?.network
  const isOnline = ref(network ? network.online : typeof navigator === 'undefined' ? true : navigator.onLine)
  const lastCheckAt = ref(new Date().toISOString())
  let unsubscribe: (() => void) | null = null

  // Zdarzenie z Cordovy niesie stan wprost - `navigator.onLine` bywa wtedy
  // nieaktualny, więc nie polegamy na samym odczycie.
  const update = (status?: NetworkStatusEvent): void => {
    isOnline.value = status ? status === 'online' : (network?.online ?? navigator.onLine)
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
    unsubscribe = subscribeNetworkStatus(update)
  })
  onUnmounted(() => {
    unsubscribe?.()
    unsubscribe = null
  })

  return { isOnline, lastCheckAt, reportNetworkFailure, reportNetworkSuccess }
}
