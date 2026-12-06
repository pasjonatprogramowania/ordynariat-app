/**
 * Progresywne ujawnianie długich list (tabele administracyjne).
 *
 * Pokazuje `initial` pozycji i doładowuje po `step`, gdy sentinel przy dole listy
 * stanie się widoczny. Brak `IntersectionObserver` (starsza przeglądarka, SSR)
 * oznacza brak progresji: zwracana jest cała lista.
 */
import { computed, ref, toValue, watch, type ComputedRef, type MaybeRefOrGetter, type Ref } from 'vue'
import { useElementVisibility } from '@vueuse/core'

/** Konfiguracja progresywnego ujawniania listy. */
export interface UseProgressiveListOptions {
  /** Liczba pozycji widoczna na starcie (min. 1, domyślnie 20). */
  initial?: number
  /** Liczba pozycji doładowywanych przy każdym ujawnieniu sentinela (min. 1, domyślnie 20). */
  step?: number
  /** Margines obserwacji sentinela (domyślnie `200px 0px`). */
  rootMargin?: string
}

/** Stan progresywnego ujawniania listy. */
export interface UseProgressiveListReturn<T> {
  /** Pozycje do wyrenderowania w bieżącym limicie. */
  visibleItems: ComputedRef<T[]>
  /** Element-sentinel obserwowany przez `IntersectionObserver`. */
  sentinelRef: Ref<HTMLElement | null>
  /** Czy w liście zostały pozycje poza limitem. */
  hasMore: ComputedRef<boolean>
  /** Function ref dla sentinela w szablonie: `:ref="setSentinel"`. */
  setSentinel: (el: unknown) => void
  /** Ręczne doładowanie kolejnego kroku. */
  showMore: () => void
  /** Powrót do początkowego limitu (np. po zmianie filtra). */
  reset: () => void
}

/** Czy dwie tablice mają te same elementy w tej samej kolejności (porównanie referencji). */
const sameElements = <T>(a: readonly T[], b: readonly T[]): boolean =>
  a.length === b.length && a.every((item, index) => item === b[index])

/**
 * Progresywne ujawnianie listy bez przeładowania całości.
 *
 * Źródło (`items`) może być refem, getterem albo zwykłą tablicą (`MaybeRefOrGetter`).
 * `visibleItems` nigdy nie ujawnia pozycji powyżej `limit`, nawet gdy lista
 * źródłowa rośnie — rośnięcie obsługuje dopiero `showMore`/sentinel.
 */
export function useProgressiveList<T>(
  items: MaybeRefOrGetter<readonly T[]>,
  options: UseProgressiveListOptions = {},
): UseProgressiveListReturn<T> {
  const initial = Math.max(1, options.initial ?? 20)
  const step = Math.max(1, options.step ?? 20)
  const rootMargin = options.rootMargin ?? '200px 0px'
  const supportsIntersectionObserver = typeof IntersectionObserver !== 'undefined'

  const limit = ref(initial)
  const sentinelRef = ref<HTMLElement | null>(null)
  const sentinelVisible = supportsIntersectionObserver
    ? useElementVisibility(sentinelRef, { rootMargin })
    : ref(false)

  const source = (): readonly T[] => toValue(items)

  // Poprzednia tablica wraca, gdy widoczny wycinek się nie zmienił: doładowanie poza
  // limitem nie przerysowuje wierszy tabeli.
  const visibleItems = computed<T[]>((previous) => {
    const next = supportsIntersectionObserver ? source().slice(0, limit.value) : [...source()]
    return previous && sameElements(previous, next) ? previous : next
  })
  const hasMore = computed(() => supportsIntersectionObserver && limit.value < source().length)

  const showMore = (): void => {
    const total = source().length
    if (limit.value < total) {
      limit.value = Math.min(total, limit.value + step)
    }
  }

  const setSentinel = (el: unknown): void => {
    sentinelRef.value = el instanceof HTMLElement ? el : null
  }

  const reset = (): void => {
    limit.value = initial
  }

  watch([sentinelVisible, hasMore], ([visible, more]) => {
    if (visible && more) showMore()
  })

  return { visibleItems, sentinelRef, setSentinel, hasMore, showMore, reset }
}
