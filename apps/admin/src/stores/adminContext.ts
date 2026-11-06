/**
 * Kontekst panelu - aktywna pielgrzymka organizatora (E3-03).
 *
 * Wybór jest widoczny w nagłówku KAŻDEGO ekranu i przeżywa restart
 * przeglądarki (localStorage, klucz `ordynariat:admin:pilgrimage`).
 * Zmiana kontekstu czyści cache poprzedniej pielgrzymki.
 */
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { clearCache } from '@ordynariat/api-client'
import type { Pilgrimage } from '@ordynariat/shared'
import { useAdminSessionStore } from './adminSession'
import { clearStoredPilgrimage, readStoredPilgrimage, writeStoredPilgrimage } from './selectedPilgrimage'

export const useAdminContextStore = defineStore('adminContext', () => {
  const available = ref<Pilgrimage[]>([])
  const activeId = ref<string>(readStoredPilgrimage()?.id ?? '')
  const loading = ref(false)
  const error = ref<string | null>(null)

  const active = computed<Pilgrimage | null>(
    () => available.value.find((p) => p.id === activeId.value) ?? null,
  )
  const hasContext = computed(() => activeId.value.length > 0)

  /** Wspólne żądanie dla równoległych wywołań (App + widok po deep linku). */
  let inFlight: Promise<void> | null = null

  /** Lista pielgrzymek organizatora - bez cache, zawiera też robocze. */
  const load = (): Promise<void> => {
    if (inFlight) return inFlight

    const task = (async (): Promise<void> => {
      const session = useAdminSessionStore()
      // Rola `user` nie może wywołać żadnego żądania do kolekcji panelu (E3-02).
      if (!session.isAuthenticated || !session.isAdmin) return
      const { repos } = session
      loading.value = true
      const result = await repos.pilgrimages.list({ perPage: 100, sort: '-start_date' })
      loading.value = false
      if (!result.ok) {
        error.value = result.error.message
        return
      }
      error.value = null
      available.value = result.data
      // Zapisany wybór wskazuje nieistniejącą pielgrzymkę - czyścimy, nie zgadujemy.
      if (activeId.value && !result.data.some((p) => p.id === activeId.value)) {
        clear()
      }
    })().finally(() => {
      inFlight = null
    })

    inFlight = task
    return task
  }

  /**
   * Wybór pielgrzymki - zapis w localStorage i czyszczenie cache treści.
   * Nazwa ląduje w storage, żeby nagłówek pokazywał ją zanim wróci lista.
   */
  const select = (id: string): void => {
    if (activeId.value === id) return
    activeId.value = id
    const pilgrimage = available.value.find((p) => p.id === id)
    writeStoredPilgrimage({
      id,
      name: pilgrimage?.name ?? '',
      selectedAt: new Date().toISOString(),
    })
    // Inna pielgrzymka = inne treści; stare wpisy cache panelu muszą zniknąć.
    clearCache({ namespace: 'admin' })
  }

  /**
   * Wejście na trasę z jawnym `:id` rozstrzyga rozjazd na korzyść adresu -
   * link do konkretnej pielgrzymki ustawia właściwy kontekst (E3-03 § 7).
   */
  const syncFromRoute = (id: string | undefined): void => {
    if (id && id !== activeId.value) select(id)
  }

  const clear = (): void => {
    activeId.value = ''
    clearStoredPilgrimage()
    clearCache({ namespace: 'admin' })
  }

  return { available, activeId, active, hasContext, loading, error, load, select, syncFromRoute, clear }
})
