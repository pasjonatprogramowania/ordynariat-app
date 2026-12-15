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
import { useGroupFeaturesStore } from '@/stores/groupFeatures'
import { useSessionStore } from '@/stores/session'
import { useUserPointsStore } from '@/stores/userPoints'
import { useChatStore } from '@/stores/chat'
import { markSessionReady, writeQueue } from '@/app/queue'
import { subscribeNetworkStatus } from '@/app/networkEvents'
import { requestPersistentStorage } from '@/app/storagePersistence'
import { adminPanelHref, DEMO_ADMIN_EMAIL, isDemoAdminAllowedLocation } from '@/utils/postLoginRedirect'
import { isCordovaApp } from '@ordynariat/shared/cordova/files'
import { clearAssistantSettings } from '@/features/assistant/settings'
import { useOfflineStore } from '@/stores/offline'
import { isOfflineSyncDue, syncPilgrimageContent } from '@/app/offlineSync'

export const initAppData = (onLastUpdated: (value: string | null, stale: boolean) => void): (() => void) => {
  const session = useSessionStore()
  const pilgrimage = usePilgrimageStore()
  const library = useLibraryStore()
  const favorites = useFavoritesStore()
  const userPoints = useUserPointsStore()
  const feedback = useFeedbackStore()
  const chat = useChatStore()
  const groupFeatures = useGroupFeaturesStore()

  // Sesja odtwarza się z localStorage, zanim widoki poproszą o dane.
  session.restore()
  // Od tego momentu wolno opróżniać kolejkę - request ma już token (A-04).
  markSessionReady()

  // Konto demo organizatora ma wgląd głównie w panelu `/admin/`, ale może korzystać z funkcji aplikacji (ADR-0090).
  const stopDemoAdminGuard = watch(
    () => session.user?.email,
    (email) => {
      if (email?.trim().toLowerCase() !== DEMO_ADMIN_EMAIL) return
      if (
        typeof window !== 'undefined' &&
        isDemoAdminAllowedLocation(window.location.pathname, window.location.hash)
      ) {
        return
      }
      // Panel ma osobne klucze sesji (A-05) - przekazujemy ją przed przejściem.
      session.handoffToAdmin()
      window.location.replace(adminPanelHref())
    },
    { immediate: true },
  )

  // Przełącznik opinii jest publiczny - nie czeka na sesję ani pielgrzymkę.
  void feedback.loadSettings()

  const loadPersonalData = async (id: string): Promise<void> => {
    await Promise.all([favorites.load(id), userPoints.load(id)])
  }

  let offlineSyncRunning = false
  /**
   * Odświeża treść pielgrzymki dla trybu offline (ADR-0079). Tylko zalogowani
   * (plan wymaga konta), najwyżej raz na godzinę, bez nakładania się wywołań.
   */
  const syncOfflineContent = async (pilgrimageId: string): Promise<void> => {
    if (offlineSyncRunning || !session.isAuthenticated) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    offlineSyncRunning = true
    try {
      const offline = useOfflineStore()
      if (!isOfflineSyncDue(offline.lastSyncAt, Date.now())) return
      const repos = await session.loadRepos()
      if (await syncPilgrimageContent(pilgrimageId, repos)) {
        offline.setLastSyncAt(new Date().toISOString())
      }
    } catch {
      /* Synchronizacja w tle jest best-effort: błąd nie może przerwać startu aplikacji. */
    } finally {
      offlineSyncRunning = false
    }
  }

  const loadAll = async (fresh = false): Promise<void> => {
    await pilgrimage.load(fresh)
    // Po restarcie offline lista może być niedostępna, ale zapisany wybór
    // wystarcza, żeby wczytać plan i punkty z cache (PR-07).
    const activeId = pilgrimage.active?.id ?? pilgrimage.activeId
    if (!activeId) return
    if (fresh) await library.load(activeId, { fresh: true })
    else await library.load(activeId)
    if (session.isAuthenticated) {
      // ADR-0093: błąd sieci zostawia ostatnią znaną listę wyłączonych funkcji.
      void groupFeatures.refresh(activeId).catch(() => undefined)
      await loadPersonalData(activeId)
    }
    void syncOfflineContent(activeId)
  }

  const RESUME_COOLDOWN_MS = 5000
  let lastResumeRefreshAt = 0

  const retryPendingWrites = (force = false): void => {
    if (!force && !navigator.onLine) return
    if (!session.isAuthenticated) {
      void writeQueue
        .list?.()
        .then((entries) => {
          if (!entries.some((entry) => entry.kind === 'registration.submit')) return
          return writeQueue.resetBackoff().then(() => writeQueue.flush('anon'))
        })
        .catch(() => undefined)
      return
    }
    void writeQueue
      .resetBackoff()
      .then(() => writeQueue.flush(session.userId ?? 'anon'))
      .catch(() => undefined)
  }

  const isAuthRejection = (kind: string): boolean => kind === 'unauthorized' || kind === 'forbidden'

  const verifySessionIfOnline = async (): Promise<boolean> => {
    if (!session.isAuthenticated) return false
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false
    const expiresAt = session.expiresAt ? Date.parse(session.expiresAt) : Number.NaN
    if (Number.isFinite(expiresAt) && expiresAt - Date.now() < 7 * 86_400_000) {
      const refreshed = await session.refresh()
      if (!refreshed.ok && isAuthRejection(refreshed.error.kind)) {
        session.logout()
        return false
      }
    }
    const userResult = await session.refreshUser()
    if (!userResult.ok && !userResult.error.retryable) {
      const recheck = await session.refresh()
      if (!recheck.ok && isAuthRejection(recheck.error.kind)) {
        session.logout()
        return false
      }
    }
    return true
  }

  const onReconnect = (status: 'online' | 'offline'): void => {
    if (status !== 'online') return
    retryPendingWrites(true)
    void (async () => {
      await verifySessionIfOnline()
      await loadAll(true)
      const activeId = pilgrimage.active?.id ?? pilgrimage.activeId
      if (activeId) {
        if (library.songs?.items?.length > 0) {
          void library.songs.load(activeId, { reset: true, fresh: true })
        }
        if (library.prayers?.items?.length > 0) {
          void library.prayers.load(activeId, { reset: true, fresh: true })
        }
      }
    })()
  }

  /** Cordova: aplikacja wraca z tła - odczytaj sieć i dokończ zaległe zapisy. */
  const onResume = (): void => {
    if (typeof navigator === 'undefined' || navigator.onLine) retryPendingWrites(true)
    const now = Date.now()
    if (now - lastResumeRefreshAt < RESUME_COOLDOWN_MS) return
    lastResumeRefreshAt = now
    void (async () => {
      await verifySessionIfOnline()
      await loadAll(true)
    })()
  }
  /** Cordova: przed przejściem w tło spróbuj wysłać, co się da. */
  const onPause = (): void => retryPendingWrites()
  /** Web: powrót do karty. W Cordovie rolę tę przejmuje `resume`. */
  const onVisibility = (): void => {
    if (isCordovaApp()) return
    if (document.visibilityState === 'visible') onResume()
  }

  let assistantCleanup: Promise<void> = Promise.resolve()

  const stopLastUpdated = watch(
    [() => library.lastUpdatedAt, () => library.stale],
    ([value, stale]) => onLastUpdated(value, stale),
    { immediate: true },
  )
  const stopAuth = watch(
    () => session.isAuthenticated,
    (authenticated) => {
      if (authenticated) {
        // Szybkie ponowne logowanie nie może wczytać danych, zanim skończy się
        // czyszczenie asystenta z poprzedniej sesji (ADR-0064 pkt 5).
        void assistantCleanup.then(() => {
          // Sesja mogła się skończyć, zanim czyszczenie dobiegło końca.
          if (!session.isAuthenticated) return
          // Po OTP lista pielgrzymek jest jeszcze pusta - ładujemy ją teraz,
          // żeby pojawiła się przypisana pielgrzymka i wybór w szufladzie.
          void loadAll()
          // Po ponownym logowaniu wpisy sprzed 401 ruszają bez ręcznego retry.
          retryPendingWrites(true)
        })
        return
      }
      // 401/wylogowanie NIE kasuje kolejki - wpisy czekają na logowanie (A-04).
      try {
        chat.stopRealtime()
      } catch {
        /* ignore */
      }
      void import('@/features/chat/cache').then((m) => m.clearAllChatCache()).catch(() => {})
      // ADR-0064: klucz OpenRouter, zgoda i historia asystenta zostają tylko do wylogowania.
      // Klucz znika synchronicznie - nowa sesja nie odczyta go przed końcem importu chunku.
      try {
        clearAssistantSettings()
      } catch {
        /* ignore */
      }
      assistantCleanup = import('@/features/assistant/storage')
        .then((m) => m.clearAssistantData())
        .catch(() => {})
      favorites.clear()
      userPoints.clear()
      groupFeatures.clear()
      if ('resetState' in chat && typeof chat.resetState === 'function') {
        chat.resetState()
      }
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
      if (session.isAuthenticated) {
        void favorites.load(id)
        void groupFeatures.refresh(id).catch(() => undefined)
      }
    },
  )

  const unsubscribeNetwork = subscribeNetworkStatus(onReconnect)
  document.addEventListener('visibilitychange', onVisibility)
  document.addEventListener('pause', onPause)
  document.addEventListener('resume', onResume)
  // Zimny start pokazuje dane z cache natychmiast, a przypisanie pielgrzymki
  // weryfikuje w tle (jeśli się zmieniło, przeładuje ze świeżymi danymi).
  void (async () => {
    const beforeAssigned = session.user?.assignedPilgrimage ?? ''
    await loadAll()
    if (!(await verifySessionIfOnline())) return
    if ((session.user?.assignedPilgrimage ?? '') !== beforeAssigned) {
      await loadAll(true)
    }
  })()
  retryPendingWrites()
  void requestPersistentStorage()

  return () => {
    stopDemoAdminGuard()
    stopLastUpdated()
    stopAuth()
    stopPilgrimage()
    unsubscribeNetwork()
    document.removeEventListener('visibilitychange', onVisibility)
    document.removeEventListener('pause', onPause)
    document.removeEventListener('resume', onResume)
  }
}
