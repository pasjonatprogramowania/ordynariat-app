/**
 * Wyłączone funkcje grupy bieżącego użytkownika (ADR-0093, #472).
 *
 * Grupa: `users.guardian_group` (opiekun) albo `participants.group` z zapisu na aktywną
 * pielgrzymkę (pielgrzym). Ostatnia znana lista żyje w localStorage, więc offline
 * aplikacja ukrywa te same zakładki; brak danych = wszystkie funkcje włączone.
 * To ukrycie interfejsu, nie zabezpieczenie danych (ADR-0093 pkt 6).
 *
 * ADR-0117: do flag grupy dochodzi flaga całej pielgrzymki (`pilgrimages.chat_disabled`).
 * Efektywna lista to suma obu źródeł - flaga grupy zostaje w cache i wraca, gdy
 * pielgrzymka znów włączy czat.
 */
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
// Podścieżka zamiast głównego wejścia: store jest w ścieżce startowej (initial JS).
import { parseDisabledFeatures, type AppFeatureId } from '@ordynariat/shared/features'
import { useSessionStore } from '@/stores/session'

const KEY = 'ordynariat:web:group-features:v1'

interface CachedFeatures {
  groupId: string
  disabled: AppFeatureId[]
  /** ADR-0117: ostatnia znana flaga czatu pielgrzymki; stary wpis jej nie ma. */
  chatDisabled: boolean
}

const read = (): CachedFeatures | null => {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (typeof raw !== 'object' || raw === null) return null
    const record = raw as Record<string, unknown>
    const groupId = record.groupId
    const disabled = parseDisabledFeatures(record.disabled)
    if (typeof groupId !== 'string' || disabled === null) return null
    return { groupId, disabled, chatDisabled: record.chatDisabled === true }
  } catch {
    return null
  }
}

const sameList = (left: readonly AppFeatureId[], right: readonly AppFeatureId[]): boolean =>
  left.length === right.length && left.every((value, index) => value === right[index])

export const useGroupFeaturesStore = defineStore('groupFeatures', () => {
  const session = useSessionStore()
  const cached = read()
  const groupId = ref(cached?.groupId ?? '')
  const groupDisabled = ref<AppFeatureId[]>(cached?.disabled ?? [])
  const pilgrimageChatDisabled = ref(cached?.chatDisabled ?? false)

  /**
   * Suma flag grupy i pielgrzymki bez duplikatów. Gdy nic się nie zmieniło,
   * zwraca tę samą referencję - bootstrap obserwuje tę listę.
   */
  const disabled = computed<AppFeatureId[]>(() => {
    const base = groupDisabled.value
    if (!pilgrimageChatDisabled.value || base.includes('chat')) return base
    return [...base, 'chat']
  })

  const persist = (): void => {
    try {
      localStorage.setItem(
        KEY,
        JSON.stringify({
          groupId: groupId.value,
          disabled: groupDisabled.value,
          chatDisabled: pilgrimageChatDisabled.value,
        }),
      )
    } catch {
      /* tryb prywatny - lista zostaje do odświeżenia strony */
    }
  }

  const set = (id: string, list: AppFeatureId[], chatDisabled = pilgrimageChatDisabled.value): void => {
    const nextChatDisabled = chatDisabled === true
    const listChanged = id !== groupId.value || !sameList(list, groupDisabled.value)
    if (!listChanged && nextChatDisabled === pilgrimageChatDisabled.value) return
    groupId.value = id
    if (listChanged) groupDisabled.value = [...list]
    pilgrimageChatDisabled.value = nextChatDisabled
    persist()
  }

  /** Flaga czatu pielgrzymki z już wczytanych danych; `undefined` zostawia ostatnią znaną. */
  const setPilgrimageChatDisabled = (value?: boolean): void => {
    if (typeof value !== 'boolean') return
    set(groupId.value, groupDisabled.value, value)
  }

  /** Numer najnowszego odświeżenia - późna odpowiedź starszego nie nadpisuje nowszej. */
  let refreshSequence = 0

  /**
   * Odświeża listę dla aktywnej pielgrzymki. Błąd sieci zostawia ostatnią znaną listę
   * i ostatnią flagę czatu. Pielgrzymkę i grupę czytamy równolegle, zawsze z sieci
   * (ADR-0117) - cache listy pielgrzymek bywa o jeden start aplikacji stary.
   */
  async function refresh(pilgrimageId: string): Promise<void> {
    if (!session.isAuthenticated || !session.userId) return
    const sequence = ++refreshSequence
    const userId = session.userId
    const repos = await session.loadRepos()
    // Oba odczyty startują naraz; grupa dopiero w tablicy, żeby wyjątek pierwszej
    // obietnicy nie zostawił drugiej bez obsługi.
    const [pilgrimage, groupFeatures] = await Promise.all([
      // `fresh`: service worker serwuje te kolekcje z 7-dniowego cache, a stara
      // flaga „czat włączony” włączyłaby czat z powrotem (ADR-0117).
      repos.pilgrimages.findFresh(pilgrimageId),
      (async () => {
        let id = session.user?.guardianGroup ?? ''
        if (!id) {
          const mine = await repos.participants.getMine(userId)
          if (!mine.ok) return undefined
          id = mine.data.find((p) => p.pilgrimage === pilgrimageId && p.status !== 'cancelled')?.group ?? ''
        }
        if (!id) return null
        const result = await repos.groups.getById(id, { fresh: true })
        return result.ok ? { id, list: result.data.disabledFeatures ?? [] } : undefined
      })(),
    ])
    if (sequence !== refreshSequence) return
    // Wylogowanie lub przełączenie konta w trakcie odczytu: wynik dotyczy już innej osoby.
    if (session.userId !== userId) return
    if (pilgrimage.ok && pilgrimage.data) setPilgrimageChatDisabled(pilgrimage.data.chatDisabled === true)
    if (groupFeatures === undefined) return
    if (groupFeatures === null) {
      set('', [])
      return
    }
    set(groupFeatures.id, groupFeatures.list)
  }

  /** Wylogowanie: następna osoba na tym urządzeniu nie dziedziczy ustawień grupy. */
  function clear(): void {
    // W odświeżenie w locie unieważniamy: jego odpowiedź nie może wskrzesić listy.
    refreshSequence++
    groupId.value = ''
    groupDisabled.value = []
    pilgrimageChatDisabled.value = false
    try {
      localStorage.removeItem(KEY)
    } catch {
      /* ignore */
    }
  }

  return {
    groupId,
    disabled,
    pilgrimageChatDisabled,
    refresh,
    setPilgrimageChatDisabled,
    clear,
  }
})
