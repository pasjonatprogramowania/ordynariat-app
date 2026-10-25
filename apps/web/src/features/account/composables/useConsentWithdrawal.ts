/**
 * Wycofanie zgody z poziomu konta (R-02) - bez kontaktu z organizatorem.
 */
import { ref } from 'vue'
import type { Result } from '@ordynariat/shared'
import { useSessionStore } from '@/stores/session'

export type ConsentKind = 'processing' | 'health' | 'image' | 'marketing'

export function useConsentWithdrawal() {
  const session = useSessionStore()
  const busy = ref(false)

  const withdraw = async (
    kind: ConsentKind,
    participantId?: string,
  ): Promise<Result<{ withdrawn: boolean; suggestAccountDeletion: boolean }>> => {
    busy.value = true
    try {
      const response = await session.client.post<{
        withdrawn?: boolean
        suggestAccountDeletion?: boolean
      }>('/api/ordynariat/consent/withdraw', { kind, participantId: participantId ?? '' })
      return {
        ok: true,
        data: {
          withdrawn: response?.withdrawn === true,
          suggestAccountDeletion: response?.suggestAccountDeletion === true,
        },
      }
    } catch {
      return {
        ok: false,
        error: {
          kind: 'server',
          message: 'Nie udało się wycofać zgody. Spróbuj ponownie.',
          retryable: true,
        },
      }
    } finally {
      busy.value = false
    }
  }

  return { busy, withdraw }
}
