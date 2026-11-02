/**
 * Anonimowe opinie - BEZ DANYCH OSOBOWYCH I BEZ CACHE.
 *
 * Store trzyma wyłącznie publiczny przełącznik z `feedback_settings`; treść
 * opinii jest wysyłana od razu do API i nigdy nie trafia do localStorage.
 * Kolekcja `feedback` nie ma relacji do konta, więc nie da się jej powiązać
 * z pielgrzymem (RODO, ADR-0010).
 */
import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { FeedbackInput } from '@ordynariat/shared'
import { useSessionStore } from './session'

/** Opinia anonimowa - źródło ustawia store, resztę formularz. */
export type AnonymousFeedbackInput = Omit<FeedbackInput, 'source'>

/** Zgłoszenie błędu w pieśni - źródło i kategoria są stałe. */
export interface SongReportInput {
  message: string
  songSlug?: string
  songTitle?: string
}

export const useFeedbackStore = defineStore('feedback', () => {
  const anonymousEnabled = ref(false)
  const loading = ref(false)
  const error = ref<string | null>(null)

  const repository = async () => (await useSessionStore().loadRepos()).feedback

  /** Publiczny odczyt flagi; brak rekordu oznacza opinie wyłączone. */
  const loadSettings = async (): Promise<void> => {
    try {
      const result = await (await repository()).settings()
      if (!result.ok) {
        anonymousEnabled.value = false
        error.value = result.error.message
        return
      }
      anonymousEnabled.value = result.data.anonymousEnabled
      error.value = null
    } catch {
      anonymousEnabled.value = false
      error.value = 'Nie udało się sprawdzić dostępności anonimowych opinii.'
    }
  }

  const submit = async (input: FeedbackInput): Promise<boolean> => {
    loading.value = true
    try {
      const result = await (await repository()).create(input)
      if (!result.ok) {
        error.value = result.error.message
        return false
      }
      error.value = null
      return true
    } catch {
      error.value = 'Nie udało się wysłać opinii. Spróbuj ponownie.'
      return false
    } finally {
      loading.value = false
    }
  }

  /** Ankieta wymaga zalogowania; rekord nadal nie zawiera identyfikatora konta. */
  const submitAnonymous = async (input: AnonymousFeedbackInput): Promise<boolean> => {
    if (!useSessionStore().isAuthenticated) {
      error.value = 'Zaloguj się, aby dodać opinię.'
      return false
    }
    return submit({ ...input, source: 'anonymous_survey' })
  }

  const submitSongReport = (input: SongReportInput): Promise<boolean> =>
    submit({ source: 'song_report', category: 'song_report', ...input })

  return { anonymousEnabled, loading, error, loadSettings, submitAnonymous, submitSongReport }
})
