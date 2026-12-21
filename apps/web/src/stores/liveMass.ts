/**
 * Trwały odtwarzacz transmisji mszy (#617, ADR-0112): element `<audio>` żyje
 * w tym store poza cyklem życia `LiveMassView.vue`, więc zmiana zakładki ani
 * zgaszony ekran nie przerywają dźwięku. Logika odtwarzania jest wspólna
 * z panelem organizatora (`@ordynariat/ui`), a tutaj dostaje sesję pielgrzyma.
 */
import { defineStore } from 'pinia'
import { createLiveMassPlayer } from '@ordynariat/ui/composables/useLiveMassPlayer'
import { sessionClient, useSessionStore } from '@/stores/session'

export type {
  LiveMassMode,
  LiveMassPlayerState,
  LiveMassSource,
} from '@ordynariat/ui/composables/useLiveMassPlayer'
export {
  ADDRESS_KEY,
  MAX_RECONNECTS,
  RECONNECT_DELAY_MS,
} from '@ordynariat/ui/composables/useLiveMassPlayer'

export const useLiveMassStore = defineStore('liveMass', () => {
  const session = useSessionStore()

  return createLiveMassPlayer({
    getStatus: async () => {
      const repos = await session.loadRepos().catch(() => null)
      return repos ? repos.liveMass.status() : { ok: false }
    },
    getTicket: async () => {
      const repos = await session.loadRepos().catch(() => null)
      return repos ? repos.liveMass.ticket() : { ok: false }
    },
    getBaseUrl: () => sessionClient.url,
  })
})
