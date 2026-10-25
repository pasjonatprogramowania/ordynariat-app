/** Reguły ekranu użytkowników (E3-11). */
export const normalizeEmail = (email: string): string => email.trim().toLowerCase()

/** Odebranie roli sobie samemu jest zablokowane (ochrona przed zamknięciem dostępu). */
export const canRevokeAdmin = (currentUserId: string | null, targetUserId: string): boolean =>
  Boolean(currentUserId) && currentUserId !== targetUserId

/** Adres przepisany w dialogu musi zgadzać się z adresem docelowym. */
export const confirmationMatches = (typed: string, expected: string): boolean =>
  normalizeEmail(typed) === normalizeEmail(expected)
