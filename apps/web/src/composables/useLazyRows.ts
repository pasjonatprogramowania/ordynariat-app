/**
 * Leniwe ujawnianie wierszy długiej listy (ADR-0103).
 *
 * Jeden `IntersectionObserver` na widok: wiersz w zasięgu `rootMargin` dostaje
 * pełną treść i przestaje być obserwowany. Brak `IntersectionObserver`
 * (starsza przeglądarka, SSR, część testów) oznacza brak leniwości: wszystko
 * jest widoczne.
 */
import { onScopeDispose, reactive } from 'vue'
import type { ComponentPublicInstance } from 'vue'

export interface UseLazyRowsOptions {
  /** Margines obserwacji (domyślnie `200px 0px`, jak w ADR-0057). */
  rootMargin?: string
}

export interface UseLazyRowsReturn {
  /** Czy wiersz o danym kluczu ma już pełną treść. */
  isVisible: (key: string) => boolean
  /** Function ref wiersza w szablonie: `:ref="(el) => observe(el, row.item.id)"`. */
  observe: (el: Element | ComponentPublicInstance | null, key: string) => void
}

export function useLazyRows(options: UseLazyRowsOptions = {}): UseLazyRowsReturn {
  const rootMargin = options.rootMargin ?? '200px 0px'
  const supportsIntersectionObserver = typeof IntersectionObserver !== 'undefined'
  const visible = reactive(new Set<string>())
  /** Klucz wiersza → obserwowany element, żeby odpiąć go przy usunięciu z listy. */
  const nodes = new Map<string, Element>()
  /** Element → klucz wiersza; `WeakMap`, bo elementy znikają razem z listą. */
  const keys = new WeakMap<Element, string>()
  let observer: IntersectionObserver | undefined

  const isVisible = (key: string): boolean => !supportsIntersectionObserver || visible.has(key)

  /** Odpina element od obserwatora i czyści oba indeksy. */
  const release = (node: Element, key: string): void => {
    observer?.unobserve(node)
    keys.delete(node)
    nodes.delete(key)
  }

  const observe = (el: Element | ComponentPublicInstance | null, key: string): void => {
    if (!supportsIntersectionObserver) return
    if (!el) {
      const node = nodes.get(key)
      if (node) release(node, key)
      return
    }
    const node = el instanceof Element ? el : el.$el instanceof Element ? el.$el : null
    if (!node || nodes.get(key) === node) return
    const previous = nodes.get(key)
    if (previous) release(previous, key)
    nodes.set(key, node)
    keys.set(node, key)
    observer ??= new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          const rowKey = keys.get(entry.target)
          if (rowKey) {
            visible.add(rowKey)
            release(entry.target, rowKey)
          }
        }
      },
      { rootMargin },
    )
    observer.observe(node)
  }

  onScopeDispose(() => observer?.disconnect())

  return { isVisible, observe }
}
