/**
 * Ulubione pieśni i modlitwy - DANE OSOBOWE, bez cache (ADR-0005 pkt 2, ADR-0014 § 5).
 *
 * Lista pochodzi wyłącznie z API; cache w localStorage nigdy nie dotyka
 * preferencji użytkownika.
 */
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { Favorite, FavoriteItemType } from '@ordynariat/shared'
import { useSessionStore } from './session'

export const useFavoritesStore = defineStore('favorites', () => {
  const items = ref<Favorite[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)

  const isFavorite = (itemType: FavoriteItemType, itemId: string): boolean =>
    items.value.some((item) => item.itemType === itemType && item.itemId === itemId)

  /** Ulubione własne użytkownika w danej pielgrzymce. */
  const load = async (pilgrimageId: string): Promise<void> => {
    const session = useSessionStore()
    const userId = session.userId
    if (!userId) {
      items.value = []
      return
    }
    loading.value = true
    const repos = await session.loadRepos()
    const result = await repos.favorites.list(pilgrimageId, {
      filter: `pilgrimage = "${pilgrimageId}" && user = "${userId}"`,
    })
    loading.value = false
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    error.value = null
    items.value = result.data
  }

  /** Czyści listę bez odpytywania API - wylogowanie zmienia kontekst użytkownika. */
  const clear = (): void => {
    items.value = []
    error.value = null
  }

  /** Dodanie ulubionej pozycji (pieśń albo modlitwa). */
  const add = async (pilgrimageId: string, itemType: FavoriteItemType, itemId: string): Promise<boolean> => {
    const session = useSessionStore()
    const repos = await session.loadRepos()
    const result = await repos.favorites.add({
      user: session.userId ?? undefined,
      pilgrimage: pilgrimageId,
      itemType,
      itemId,
    })
    if (!result.ok) {
      // Konflikt unikalności albo inny błąd: stan konta jest prawdą, nie lokalna lista.
      const message = result.error.message
      await load(pilgrimageId)
      error.value = message
      return false
    }
    if (!isFavorite(itemType, itemId)) {
      items.value = [...items.value, result.data]
    }
    return true
  }

  /** Usunięcie ulubionej pozycji. */
  const remove = async (id: string): Promise<boolean> => {
    const session = useSessionStore()
    const repos = await session.loadRepos()
    const result = await repos.favorites.remove(id)
    if (!result.ok) {
      error.value = result.error.message
      return false
    }
    items.value = items.value.filter((item) => item.id !== id)
    return true
  }

  /** Przełączenie ulubionej - dodaje albo usuwa, zależnie od stanu. */
  const toggle = async (
    pilgrimageId: string,
    itemType: FavoriteItemType,
    itemId: string,
  ): Promise<boolean> => {
    const existing = items.value.find((item) => item.itemType === itemType && item.itemId === itemId)
    if (existing) return remove(existing.id)
    return add(pilgrimageId, itemType, itemId)
  }

  const count = computed(() => items.value.length)

  return { items, loading, error, count, isFavorite, load, clear, add, remove, toggle }
})
