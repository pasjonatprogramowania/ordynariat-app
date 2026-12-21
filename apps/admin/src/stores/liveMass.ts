/**
 * Msza na żywo w panelu organizatora (#650): ten sam odtwarzacz co w aplikacji
 * pielgrzyma (`@ordynariat/ui`), podłączony do repozytoriów i adresu API panelu.
 */
import { defineStore } from 'pinia'
import { createLiveMassPlayer } from '@ordynariat/ui/composables/useLiveMassPlayer'
import { adminClient, adminRepos } from '@/stores/adminSession'

export const useLiveMassStore = defineStore('liveMass', () =>
  createLiveMassPlayer({
    getStatus: () => adminRepos.liveMass.status(),
    getTicket: () => adminRepos.liveMass.ticket(),
    getBaseUrl: () => adminClient.url,
  }),
)
