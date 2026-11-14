/**
 * Własne punkty na trasie - DANE OSOBOWE, bez cache (ADR-0005 pkt 2).
 *
 * Punkt zapisuje pielgrzym na telefonie; współrzędne nigdy nie opuszczają
 * urządzenia poza żądaniem do API (ADR-0013 § 5).
 */
import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { UserPoint } from '@ordynariat/shared'
import { useSessionStore } from './session'

export const useUserPointsStore = defineStore('userPoints', () => {
  const points = ref<UserPoint[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)

  /** Własne punkty pielgrzyma w danej pielgrzymce. */
  const load = async (pilgrimageId: string): Promise<void> => {
    const session = useSessionStore()
    const userId = session.userId
    if (!userId) {
      points.value = []
      return
    }
    loading.value = true
    const repos = await session.loadRepos()
    const result = await repos.userPoints.list(pilgrimageId, {
      filter: `pilgrimage = "${pilgrimageId}" && user = "${userId}"`,
    })
    loading.value = false
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    error.value = null
    points.value = result.data
  }

  /** Dodanie punktu - wymaga zalogowania (punkt jest prywatny). */
  const add = async (
    pilgrimageId: string,
    name: string,
    lat: number,
    lng: number,
    note?: string,
  ): Promise<boolean> => {
    const session = useSessionStore()
    const repos = await session.loadRepos()
    const result = await repos.userPoints.create({
      user: session.userId ?? undefined,
      pilgrimage: pilgrimageId,
      name,
      lat,
      lng,
      note,
    })
    if (!result.ok) {
      error.value = result.error.message
      return false
    }
    points.value = [...points.value, result.data]
    return true
  }

  /** Usunięcie punktu. */
  const remove = async (id: string): Promise<boolean> => {
    const session = useSessionStore()
    const repos = await session.loadRepos()
    const result = await repos.userPoints.remove(id)
    if (!result.ok) {
      error.value = result.error.message
      return false
    }
    points.value = points.value.filter((point) => point.id !== id)
    return true
  }

  /** Czyszczenie własnych punktów w pamięci po wylogowaniu. */
  const clear = (): void => {
    points.value = []
    error.value = null
  }

  return { points, loading, error, load, add, remove, clear }
})
