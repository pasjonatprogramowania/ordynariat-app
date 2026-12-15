/**
 * Wyłączone funkcje grupy bieżącego użytkownika (ADR-0093, #472).
 *
 * Grupa: `users.guardian_group` (opiekun) albo `participants.group` z zapisu na aktywną
 * pielgrzymkę (pielgrzym). Ostatnia znana lista żyje w localStorage, więc offline
 * aplikacja ukrywa te same zakładki; brak danych = wszystkie funkcje włączone.
 * To ukrycie interfejsu, nie zabezpieczenie danych (ADR-0093 pkt 6).
 */
import { defineStore } from 'pinia'
import { ref } from 'vue'
// Podścieżka zamiast głównego wejścia: store jest w ścieżce startowej (initial JS).
import { parseDisabledFeatures, type AppFeatureId } from '@ordynariat/shared/features'
import { useSessionStore } from '@/stores/session'

const KEY = 'ordynariat:web:group-features:v1'

interface CachedFeatures {
  groupId: string
  disabled: AppFeatureId[]
}

const read = (): CachedFeatures | null => {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (typeof raw !== 'object' || raw === null) return null
    const groupId = (raw as Record<string, unknown>).groupId
    const disabled = parseDisabledFeatures((raw as Record<string, unknown>).disabled)
    if (typeof groupId !== 'string' || disabled === null) return null
    return { groupId, disabled }
  } catch {
    return null
  }
}

export const useGroupFeaturesStore = defineStore('groupFeatures', () => {
  const session = useSessionStore()
  const cached = read()
  const groupId = ref(cached?.groupId ?? '')
  const disabled = ref<AppFeatureId[]>(cached?.disabled ?? [])

  const set = (id: string, list: AppFeatureId[]): void => {
    groupId.value = id
    disabled.value = list
    try {
      localStorage.setItem(KEY, JSON.stringify({ groupId: id, disabled: list }))
    } catch {
      /* tryb prywatny - lista zostaje do odświeżenia strony */
    }
  }

  /**
   * Odświeża listę dla aktywnej pielgrzymki. Błąd sieci zostawia ostatnią znaną listę.
   */
  async function refresh(pilgrimageId: string): Promise<void> {
    if (!session.isAuthenticated || !session.userId) return
    const repos = await session.loadRepos()
    let id = session.user?.guardianGroup ?? ''
    if (!id) {
      const mine = await repos.participants.getMine(session.userId)
      if (!mine.ok) return
      const signup = mine.data.find((p) => p.pilgrimage === pilgrimageId && p.status !== 'cancelled')
      id = signup?.group ?? ''
    }
    if (!id) {
      set('', [])
      return
    }
    const group = await repos.groups.getById(id)
    if (!group.ok) return
    set(id, group.data.disabledFeatures ?? [])
  }

  /** Wylogowanie: następna osoba na tym urządzeniu nie dziedziczy ustawień grupy. */
  function clear(): void {
    groupId.value = ''
    disabled.value = []
    try {
      localStorage.removeItem(KEY)
    } catch {
      /* ignore */
    }
  }

  return { groupId, disabled, refresh, clear }
})
