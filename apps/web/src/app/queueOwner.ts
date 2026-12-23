import type { QueuedWrite } from '@ordynariat/api-client'

/**
 * #768: czy wpis kolejki może wysłać zalogowana osoba (`null` = gość).
 * Zapis na pielgrzymkę zrobiony bez logowania niesie własne dane, więc wyśle go każdy;
 * pozostałe wpisy tylko konto, z którego powstały.
 */
export const isOwnWrite = (
  write: Pick<QueuedWrite, 'kind' | 'ownerId'>,
  userId: string | null | undefined,
): boolean =>
  write.ownerId === (userId ?? 'anon') || (write.ownerId === 'anon' && write.kind === 'registration.submit')
