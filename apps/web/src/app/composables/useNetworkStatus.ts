/**
 * Stan połączenia z siecią (P-07).
 *
 * `navigator.onLine` kłamie przy captive portal, więc stan jest korygowany
 * realnym wynikiem żądań (`reportNetworkFailure` / `reportNetworkSuccess`).
 * Brak sieci to informacja, nie błąd - kompozycja nie blokuje interfejsu.
 */
import { onMounted, onUnmounted, ref } from 'vue'

export const useNetworkStatus = () => {
  const isOnline = ref(typeof navigator === 'undefined' ? true : navigator.onLine)
  const lastCheckAt = ref(new Date().toISOString())

  const update = (): void => {
    isOnline.value = navigator.onLine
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

  onMounted(() => {
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
  })
  onUnmounted(() => {
    window.removeEventListener('online', update)
    window.removeEventListener('offline', update)
  })

  return { isOnline, lastCheckAt, reportNetworkFailure, reportNetworkSuccess }
}
