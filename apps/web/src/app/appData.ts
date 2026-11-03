/**
 * Warstwa danych aplikacji pielgrzyma - ładowana po pierwszym renderze.
 *
 * Dzięki temu bootstrap nie ciągnie Pinii, api-client ani zod na krytycznej
 * ścieżce: shell jest widoczny wcześniej, a długie zadania startowe są mniejsze.
 */
import { watch } from 'vue'
import { useFavoritesStore } from '@/stores/favorites'
import { useFeedbackStore } from '@/stores/feedback'
import { useLibraryStore } from '@/stores/library'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'
import { useUserPointsStore } from '@/stores/userPoints'
import { writeQueue } from '@/app/queue'
import { ADMIN_PANEL_PATH, DEMO_ADMIN_EMAIL } from '@/utils/postLoginRedirect'

export const initAppData = (onLastUpdated: (value: string | null) => void): (() => void) => {
  const session = useSessionStore()
  const pilgrimage = usePilgrimageStore()
  const library = useLibraryStore()
  const favorites = useFavoritesStore()
  const userPoints = useUserPointsStore()
  const feedback = useFeedbackStore()

  // Sesja odtwarza się z localStorage, zanim widoki poproszą o dane.
  session.restore()

  // Konto demo organizatora ma wgląd tylko w panelu `/admin/`.
  const stopDemoAdminGuard = watch(
    () => session.user?.email,
    (email) => {
      if (email?.trim().toLowerCase() === DEMO_ADMIN_EMAIL) window.location.replace(ADMIN_PANEL_PATH)
    },
    { immediate: true },
  )

  // Przełącznik opinii jest publiczny - nie czeka na sesję ani pielgrzymkę.
  void feedback.loadSettings()

  const loadPersonalData = async (id: string): Promise<void> => {
    await Promise.all([favorites.load(id), userPoints.load(id)])
  }

  const loadAll = async (): Promise<void> => {
    await pilgrimage.load()
    const activeId = pilgrimage.active?.id
    if (!activeId) return
    await library.load(activeId)
    if (session.isAuthenticated) {
      await loadPersonalData(activeId)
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
      if (authenticated) {
        // Po OTP lista pielgrzymek jest jeszcze pusta - ładujemy ją teraz,
        // żeby pojawiła się przypisana pielgrzymka i wybór w szufladzie.
        void loadAll()
        return
      }
      void writeQueue.clear().catch(() => undefined)
      favorites.clear()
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
      if (!id) return
      void library.load(id)
      if (session.isAuthenticated) void favorites.load(id)
    },
  )

  window.addEventListener('online', onReconnect)
  // Przypisanie do pielgrzymki zmienia organizator; odśwież rekord konta,
  // zanim zdecydujemy, czy pokazać plan (ADR-0026). Offline zostaje cache.
  void (async () => {
    if (session.isAuthenticated) {
      // Token wygasa po 30 dniach. Odświeżamy go zawczasu (ostatnie 7 dni),
      // żeby użytkownik nie został wylogowany bez wyraźnego powodu.
      const expiresAt = session.expiresAt ? Date.parse(session.expiresAt) : Number.NaN
      if (Number.isFinite(expiresAt) && expiresAt > Date.now() && expiresAt - Date.now() < 7 * 86_400_000) {
        await session.refresh()
      }
      await session.refreshUser()
    }
    await loadAll()
  })()
  retryPendingWrites()

  return () => {
    stopDemoAdminGuard()
    stopLastUpdated()
    stopAuth()
    stopPilgrimage()
    window.removeEventListener('online', onReconnect)
  }
}
