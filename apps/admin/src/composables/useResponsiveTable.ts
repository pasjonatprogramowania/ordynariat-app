/**
 * Responsywna paginacja tabel administracyjnych.
 *
 * Telefon (do 600 px): 10 wierszy, tablet (do 1280 px): 25, desktop: 50.
 * Wartości są takie same jak w `Quasar` breakpointach `sm` i `md`.
 */
import { computed, type ComputedRef } from 'vue'
import { useQuasar } from 'quasar'

/** Rozmiary strony dostępne w selektorze tabeli. */
export const ROWS_PER_PAGE_OPTIONS: number[] = [10, 25, 50, 100]

/** Domyślny rozmiar strony dla szerokości ekranu (px). */
export function defaultRowsPerPage(width: number): 10 | 25 | 50 {
  if (width < 600) return 10
  if (width < 1280) return 25
  return 50
}

/** Reaktywny rozmiar strony i opcje selektora dla bieżącego ekranu. */
export function useResponsiveTable(): {
  rowsPerPage: ComputedRef<number>
  rowsPerPageOptions: number[]
  /** Telefon (< 1024 px, `md`): QTable renderuje się jako karty (`grid`). */
  isGrid: ComputedRef<boolean>
} {
  const $q = useQuasar()
  const rowsPerPage = computed(() => defaultRowsPerPage($q.screen.width))
  const isGrid = computed(() => $q.screen.lt.md)
  return { rowsPerPage, rowsPerPageOptions: ROWS_PER_PAGE_OPTIONS, isGrid }
}
