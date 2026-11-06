/**
 * Wybrana pielgrzymka - kontekst całej aplikacji (F-09, ADR-0007 § 7).
 *
 * Wybór jest widoczny w UI (pasek aplikacji) i przeżywa restart przeglądarki
 * (localStorage). Zmiana pielgrzymki czyści cache treści publicznych.
 */
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { cachedResult } from '@ordynariat/api-client'
import { COLLECTIONS } from '@ordynariat/shared'
import type { Pilgrimage } from '@ordynariat/shared'
import { useSessionStore } from './session'

const STORAGE_KEY = 'ordynariat:pilgrimage'

const readStored = (): string => {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

const writeStored = (id: string): void => {
  try {
    localStorage.setItem(STORAGE_KEY, id)
  } catch {
    /* tryb prywatny - wybór żyje tylko w pamięci */
  }
}

export const usePilgrimageStore = defineStore('pilgrimage', () => {
  const pilgrimages = ref<Pilgrimage[]>([])
  const activeId = ref<string>(readStored())
  const loading = ref(false)
  const error = ref<string | null>(null)

  /** Wybrana pielgrzymka - null, dopóki lista nie wróci z API. */
  const active = computed<Pilgrimage | null>(
    () => pilgrimages.value.find((p) => p.id === activeId.value) ?? pilgrimages.value[0] ?? null,
  )

  /** Wybór pielgrzymki - zapis w localStorage i czyszczenie cache treści. */
  const select = (id: string): void => {
    if (activeId.value === id) return
    activeId.value = id
    writeStored(id)
    // Inna pielgrzymka = inne treści; stare wpisy cache muszą zniknąć (ADR-0014 § 6.4).
    // Czyszczenie poza krytyczną ścieżką startu (issue #168).
    void import('@ordynariat/api-client').then((m) => m.clearCache()).catch(() => undefined)
  }

  /** Lista opublikowanych pielgrzymek - treść publiczna, więc z cache. */
  const load = async (fresh = false): Promise<void> => {
    const session = useSessionStore()
    const repos = await session.loadRepos()
    loading.value = true
    // Lista jest zależna od przypisania konta - zakres cache zawiera użytkownika,
    // żeby jedna sesja nie zobaczyła pielgrzymki innej (PR-07).
    // Reguła API zwraca wyłącznie pielgrzymkę przypisaną do konta (ADR-0026),
    // także archiwalną - dlatego nie filtrujemy tu po statusie.
    const result = await cachedResult(
      COLLECTIONS.pilgrimages,
      `assigned:${session.userId ?? 'anon'}`,
      () => repos.pilgrimages.list({ sort: '-start_date', ...(fresh ? { fresh: true } : {}) }),
      'web',
      { fresh },
    )
    loading.value = false
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    error.value = null
    pilgrimages.value = result.data
    if (!result.data.some((p) => p.id === activeId.value)) {
      const first = result.data[0]
      if (first) {
        activeId.value = first.id
        writeStored(first.id)
      }
    }
  }

  return { pilgrimages, activeId, active, loading, error, load, select }
})
