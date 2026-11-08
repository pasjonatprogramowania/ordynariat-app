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
import { markSessionReady, writeQueue } from '@/app/queue'
import { subscribeNetworkStatus } from '@/app/networkEvents'
import { requestPersistentStorage } from '@/app/storagePersistence'
import { wantsAccountSwitch } from '@/utils/accountSwitch'
import { adminPanelHref, DEMO_ADMIN_EMAIL } from '@/utils/postLoginRedirect'
import { isCordovaApp } from '@ordynariat/shared/cordova/files'

export const initAppData = (onLastUpdated: (value: string | null, stale: boolean) => void): (() => void) => {
  const session = useSessionStore()
  const pilgrimage = usePilgrimageStore()
  const library = useLibraryStore()
  const favorites = useFavoritesStore()
  const userPoints = useUserPointsStore()
  const feedback = useFeedbackStore()

  // Sesja odtwarza się z localStorage, zanim widoki poproszą o dane.
  session.restore()
  // Jawne przełączenie konta linkiem z panelu (?switch=1): czyścimy sesję
  // pielgrzyma ZANIM bramki i strażnik demo-admina ją odczytają, inaczej
  // link zapętla się między aplikacjami (bramka gościa / powrót do panelu).
  if (wantsAccountSwitch()) session.logout()
  // Od tego momentu wolno opróżniać kolejkę - request ma już token (A-04).
  markSessionReady()

  // Konto demo organizatora ma wgląd tylko w panelu `/admin/`.
  const stopDemoAdminGuard = watch(
    () => session.user?.email,
    (email) => {
      if (email?.trim().toLowerCase() !== DEMO_ADMIN_EMAIL) return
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

  const loadAll = async (fresh = false): Promise<void> => {
    await pilgrimage.load(fresh)
    // Po restarcie offline lista może być niedostępna, ale zapisany wybór
    // wystarcza, żeby wczytać plan i punkty z cache (PR-07).
    const activeId = pilgrimage.active?.id ?? pilgrimage.activeId
    if (!activeId) return
    if (fresh) await library.load(activeId, { fresh: true })
    else await library.load(activeId)
    if (session.isAuthenticated) {
      await loadPersonalData(activeId)
    }
  }

  const retryPendingWrites = (force = false): void => {
    // Bez sesji zapis nie ma `Authorization` - czekamy na logowanie.
    if (!session.isAuthenticated) return
    if (!force && !navigator.onLine) return
    void writeQueue
      .resetBackoff()
      .then(() => writeQueue.flush())
      .catch(() => undefined)
  }

  const onReconnect = (status: 'online' | 'offline'): void => {
    if (status !== 'online') return
    retryPendingWrites(true)
    void loadAll(true)
  }

  /** Cordova: aplikacja wraca z tła - odczytaj sieć i dokończ zaległe zapisy. */
  const onResume = (): void => {
    if (typeof navigator === 'undefined' || navigator.onLine) retryPendingWrites(true)
    void loadAll(true)
  }
  /** Cordova: przed przejściem w tło spróbuj wysłać, co się da. */
  const onPause = (): void => retryPendingWrites()
  /** Web: powrót do karty. W Cordovie rolę tę przejmuje `resume`. */
  const onVisibility = (): void => {
    if (isCordovaApp()) return
    if (document.visibilityState === 'visible') onResume()
  }

  const stopLastUpdated = watch(
    [() => library.lastUpdatedAt, () => library.stale],
    ([value, stale]) => onLastUpdated(value, stale),
    { immediate: true },
  )
  const stopAuth = watch(
    () => session.isAuthenticated,
    (authenticated) => {
      if (authenticated) {
        // Po OTP lista pielgrzymek jest jeszcze pusta - ładujemy ją teraz,
        // żeby pojawiła się przypisana pielgrzymka i wybór w szufladzie.
        void loadAll()
        // Po ponownym logowaniu wpisy sprzed 401 ruszają bez ręcznego retry.
        retryPendingWrites(true)
        return
      }
      // 401/wylogowanie NIE kasuje kolejki - wpisy czekają na logowanie (A-04).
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

  const unsubscribeNetwork = subscribeNetworkStatus(onReconnect)
  document.addEventListener('visibilitychange', onVisibility)
  document.addEventListener('pause', onPause)
  document.addEventListener('resume', onResume)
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
