/**
 * Adresy zdjęć wydarzeń planu (ADR-0102).
 *
 * Plik `events.image` jest `protected`, więc adres dostaje token plików
 * (ważny 180 s) zamiast tokenu sesji. Token trzymamy tylko w pamięci
 * komponentu - nigdy w `localStorage` ani cache treści.
 */
import { ref } from 'vue'
import { apiBaseForPage, COLLECTIONS } from '@ordynariat/shared'
import type { PilgrimageEvent } from '@ordynariat/shared'
import { buildFileUrl } from '@ordynariat/api-client'
import { sessionClient } from '@/stores/session'

export const useEventImage = (): {
  imageUrl: (event: PilgrimageEvent) => string
  refreshToken: () => Promise<void>
} => {
  const fileToken = ref('')
  /** Dopóki token nie wróci, nie budujemy adresu - żeby nie strzelać żądaniem bez tokenu. */
  const ready = ref(false)

  const refreshToken = async (): Promise<void> => {
    try {
      // Brak sesji zwraca '' - obraz po prostu się nie wczyta (placeholder).
      fileToken.value = await sessionClient.ensureFileToken().catch(() => '')
    } finally {
      ready.value = true
    }
  }

  const imageUrl = (event: PilgrimageEvent): string => {
    if (!event.image || !ready.value) return ''
    const base = apiBaseForPage(import.meta.env.VITE_PB_URL ?? '', globalThis.location?.origin ?? '')
    return base ? buildFileUrl(base, COLLECTIONS.events, event.id, event.image, fileToken.value) : ''
  }

  return { imageUrl, refreshToken }
}
