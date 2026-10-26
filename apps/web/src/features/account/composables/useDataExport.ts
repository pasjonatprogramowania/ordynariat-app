/**
 * Pobranie eksportu własnych danych jako plik JSON (R-04).
 * Plik powstaje wyłącznie na urządzeniu użytkownika - nie jest nigdzie wysyłany.
 */
import { ref } from 'vue'
import { useSessionStore } from '@/stores/session'

export function useDataExport() {
  const session = useSessionStore()
  const busy = ref(false)

  const download = async (): Promise<{ ok: boolean; count: number }> => {
    busy.value = true
    try {
      const repos = await session.loadRepos()
      const result = await repos.gdpr.exportMyData()
      if (!result.ok) return { ok: false, count: 0 }
      const url = URL.createObjectURL(result.data.blob)
      try {
        const link = document.createElement('a')
        link.href = url
        link.download = result.data.filename
        link.rel = 'noopener'
        document.body.appendChild(link)
        link.click()
        link.remove()
      } finally {
        URL.revokeObjectURL(url)
      }
      return { ok: true, count: result.data.recordCount }
    } finally {
      busy.value = false
    }
  }

  return { busy, download }
}
