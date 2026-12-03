/**
 * Tryb widoku panelu - edycja albo podgląd (issue #337, S1).
 *
 * Własny klucz i brak związku z sesją: wylogowanie ani czyszczenie cache
 * nie mogą zmienić trybu, a wybór ma przeżyć odświeżenie strony.
 */
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { adminViewModeSchema } from '@ordynariat/shared'
import type { AdminViewMode } from '@ordynariat/shared'

export type { AdminViewMode }

export const ADMIN_VIEW_MODE_KEY = 'ordynariat:admin:viewMode'

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

const storage = (override?: StorageLike | null): StorageLike | null => {
  if (override !== undefined) return override
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** Nieznana wartość (stary format, ręczna edycja) znaczy bezpiecznie edycję. */
export const parseViewMode = (raw: unknown): AdminViewMode => {
  const parsed = adminViewModeSchema.safeParse(raw)
  return parsed.success ? parsed.data : 'edit'
}

export const readStoredViewMode = (override?: StorageLike | null): AdminViewMode => {
  try {
    return parseViewMode(storage(override)?.getItem(ADMIN_VIEW_MODE_KEY) ?? null)
  } catch {
    /* tryb prywatny / zablokowany storage - zostaje domyślna edycja */
    return 'edit'
  }
}

export const writeStoredViewMode = (mode: AdminViewMode, override?: StorageLike | null): void => {
  try {
    const store = storage(override)
    if (!store) return
    // happy-dom wiąże metody Storage z instancją przy pierwszym użyciu,
    // więc wołamy prototyp, by zapis szedł przez bieżącą implementację.
    if (typeof Storage !== 'undefined' && store instanceof Storage) {
      Storage.prototype.setItem.call(store, ADMIN_VIEW_MODE_KEY, mode)
    } else {
      store.setItem(ADMIN_VIEW_MODE_KEY, mode)
    }
  } catch {
    /* quota / tryb prywatny - tryb żyje tylko w pamięci */
  }
}

export const useAdminViewModeStore = defineStore('adminViewMode', () => {
  const mode = ref<AdminViewMode>(readStoredViewMode())
  const isPreview = computed(() => mode.value === 'preview')
  const isEdit = computed(() => mode.value === 'edit')

  const setMode = (next: AdminViewMode): void => {
    // Walidacja także dla wywołań z kodu/JS bez typów.
    const validated = parseViewMode(next)
    mode.value = validated
    writeStoredViewMode(validated)
  }

  const toggle = (): void => setMode(mode.value === 'edit' ? 'preview' : 'edit')
  const resetToEdit = (): void => setMode('edit')

  /** Inne karty tej samej przeglądarki zmieniają tryb razem z tą kartą. */
  const installStorageSync = (): (() => void) => {
    if (typeof window === 'undefined') return () => undefined
    const handler = (event: StorageEvent): void => {
      if (event.key === ADMIN_VIEW_MODE_KEY) mode.value = parseViewMode(event.newValue)
    }
    window.addEventListener('storage', handler)
    return () => window.removeEventListener('storage', handler)
  }

  return { mode, isPreview, isEdit, setMode, toggle, resetToEdit, installStorageSync }
})
