/**
 * Paleta Quasara - paleta Ordynariatu (AGENTS.md § 8.3, ADR-0015).
 *
 * Nazwy klas pomocniczych (`bg-primary`, `text-negative`, ...) generuje Quasar
 * z tych ośmiu kolorów marki. Własnych klas CSS nie dodajemy.
 */
import type { QuasarUIConfiguration } from 'quasar'

export const ordinariatBrand: NonNullable<QuasarUIConfiguration['brand']> = {
  primary: '#35444C',
  secondary: '#1A1A00',
  accent: '#516169',
  dark: '#1A1A1A',
  positive: '#2E6B4F',
  negative: '#BA1A1A',
  info: '#516169',
  warning: '#8A6D1F',
}

/** Domyślne ustawienia komunikatów (Notify) - krótki czas, czytelny komunikat. */
export const ordinariatNotify: NonNullable<QuasarUIConfiguration['notify']> = {
  position: 'top',
  timeout: 4000,
  textColor: 'white',
}
