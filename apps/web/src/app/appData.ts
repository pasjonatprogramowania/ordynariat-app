/**
 * Warstwa danych aplikacji pielgrzyma - ładowana po pierwszym renderze.
 *
 * Dzięki temu bootstrap nie ciągnie Pinii, api-client ani zod na krytycznej
 * ścieżce: shell jest widoczny wcześniej, a długie zadania startowe są mniejsze.
 */
import { watch } from 'vue'
import { useFavoritesStore } from '@/stores/favorites'
import { useLibraryStore } from '@/stores/library'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'
import { useUserPointsStore } from '@/stores/userPoints'
import { writeQueue } from '@/app/queue'

export const initAppData = (onLastUpdated: (value: string | null) => void): (() => void) => {
  const session = useSessionStore()
  const pilgrimage = usePilgrimageStore()
  const library = useLibraryStore()
  const favorites = useFavoritesStore()
  const userPoints = useUserPointsStore()

  // Sesja odtwarza się z localStorage, zanim widoki poproszą o dane.
  session.restore()

  const loadAll = async (): Promise<void> => {
    await pilgrimage.load()
    const activeId = pilgrimage.active?.id
    if (!activeId) return
    await library.load(activeId)
    if (session.isAuthenticated) {
      await Promise.all([favorites.load(activeId), userPoints.load(activeId)])
    }
  }

  const retryPendingWrites = (): void => {
    if (navigator.onLine) void writeQueue.flush().catch(() => undefined)
  }

  const onReconnect = (): void => {
    retryPendingWrites()
    void loadAll()
  }

  const stopLastUpdated = watch(() => library.lastUpdatedAt, onLastUpdated, { immediate: true })
  const stopAuth = watch(
    () => session.isAuthenticated,
    (authenticated) => {
      if (authenticated) return
      void writeQueue.clear().catch(() => undefined)
      try {
        sessionStorage.removeItem('ordynariat:signup:draft')
      } catch {
        /* ignore */
      }
    },
  )
  const stopPilgrimage = watch(
    () => pilgrimage.activeId,
    (id) => {
      if (id) void library.load(id)
    },
  )

  window.addEventListener('online', onReconnect)
  void loadAll()
  retryPendingWrites()

  return () => {
    stopLastUpdated()
    stopAuth()
    stopPilgrimage()
    window.removeEventListener('online', onReconnect)
  }
}
