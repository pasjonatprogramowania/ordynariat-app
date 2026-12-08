/**
 * Adres subskrypcji kalendarza (feed iCal) bieżącej pielgrzymki (E5, C-01).
 *
 * Adres zawiera token, więc jest trzymany TYLKO w pamięci modułu —
 * nigdy w `localStorage` ani w cache IndexedDB.
 */
import { ref, type Ref } from 'vue'
import { apiBaseForPage, fail, ok } from '@ordynariat/shared'
import type { AppError, Result } from '@ordynariat/shared'
import type { Repositories } from '@ordynariat/api-client'
import { resolveFeedOrigin } from '@/features/plan/utils/calendarSubscription'
import { useClipboard } from '@ordynariat/ui'
import { useI18n } from 'vue-i18n'
import { useSessionStore } from '@/stores/session'

const feedUrl: Ref<string | null> = ref(null)
const activePilgrimageId: Ref<string | null> = ref(null)
const loading: Ref<boolean> = ref(false)
const error: Ref<AppError | null> = ref(null)
let calendarRepo: Repositories['calendar'] | null = null

export const useCalendarFeed = (): {
  feedUrl: Ref<string | null>
  loading: Ref<boolean>
  error: Ref<AppError | null>
  ensureFeedUrl: (pilgrimageId: string) => Promise<Result<string>>
  copyFeedUrl: () => Promise<Result<void>>
  eventIcsUrl: (eventId: string) => string | null
} => {
  /** Pobiera adres raz i trzyma go w pamięci; kolejne wołania zwracają cache. */
  const ensureFeedUrl = async (pilgrimageId: string): Promise<Result<string>> => {
    // Inna pielgrzymka = inny token; stary adres nie może wyciec do nowego kontekstu.
    if (feedUrl.value && activePilgrimageId.value === pilgrimageId) return ok(feedUrl.value)
    if (activePilgrimageId.value !== pilgrimageId) {
      feedUrl.value = null
      activePilgrimageId.value = pilgrimageId
    }
    loading.value = true
    error.value = null
    try {
      const repos = await useSessionStore().loadRepos()
      calendarRepo = repos.calendar
      const result = await calendarRepo.feedUrl(pilgrimageId)
      if (result.ok) {
        // Publiczne API jest tym samym originem co strona; w APK strona działa
        // pod `http://localhost`, a feed musi wskazać publiczny origin z env.
        const pageOrigin = globalThis.location?.origin ?? ''
        let apiOrigin = pageOrigin
        try {
          const configured = apiBaseForPage(import.meta.env.VITE_PB_URL ?? pageOrigin, pageOrigin)
          apiOrigin = new URL(configured || pageOrigin, pageOrigin).origin
        } catch {
          apiOrigin = pageOrigin
        }
        feedUrl.value = resolveFeedOrigin(
          result.data,
          pageOrigin,
          apiOrigin,
          import.meta.env.VITE_PUBLIC_FEED_ORIGIN,
        )
      } else {
        error.value = result.error
      }
      return result
    } finally {
      loading.value = false
    }
  }

  /** Kopiuje adres do schowka; brak wsparcia lub odmowa to `forbidden`, nie wyjątek. */
  const { copy: copyToClipboard } = useClipboard()
  const { t } = useI18n()

  const copyFeedUrl = async (): Promise<Result<void>> => {
    if (!feedUrl.value) {
      return fail({
        kind: 'server',
        message: 'Adres kalendarza jest chwilowo niedostępny. Spróbuj ponownie później.',
        retryable: false,
      })
    }
    const copied = await copyToClipboard(feedUrl.value, {
      successMessage: t('calendar.copied'),
      failureMessage: t('calendar.copyFailed'),
    })
    if (copied) return ok(undefined)
    return fail({
      kind: 'forbidden',
      message: 'Nie udało się skopiować. Zaznacz adres i skopiuj go ręcznie.',
      retryable: false,
    })
  }

  /** Adres pliku `.ics` wydarzenia; `null`, dopóki feed nie został pobrany. */
  const eventIcsUrl = (eventId: string): string | null => {
    if (!feedUrl.value || !calendarRepo) return null
    return calendarRepo.eventIcsUrl(feedUrl.value, eventId)
  }

  return { feedUrl, loading, error, ensureFeedUrl, copyFeedUrl, eventIcsUrl }
}

/** Czyści stan modułu — tylko do testów. */
export const resetCalendarFeedForTests = (): void => {
  feedUrl.value = null
  activePilgrimageId.value = null
  loading.value = false
  error.value = null
  calendarRepo = null
}
