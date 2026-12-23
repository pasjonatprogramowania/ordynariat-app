/**
 * #755: rozpoznawanie kopii lokalnej (wysyłanej, w kolejce, nieudanej) po wierszu serwera.
 * Czysta funkcja: bez Vue, bez sieci - wspólna dla dociągu (`mergeCaughtUp`) i listy web (ADR-0014 § 1).
 */

/** Pola potrzebne do rozpoznania kopii: autor i szyfrogram albo jawna treść. */
export interface PendingCopyMessage {
  id: string
  author?: string
  body?: string
  ciphertext?: string
  type?: string
}

/**
 * Ta sama wiadomość czekająca lokalnie co wiersz serwera: ten sam autor i szyfrogram.
 * Gdy choć jedna strona ma szyfrogram, pasuje wyłącznie równy szyfrogram - jawna treść
 * nie potwierdza zaszyfrowanej kopii (stary wiersz sprzed szyfrowania). Dopiero gdy
 * obie strony są jawne, liczy się niepusta treść. Tekst wychodzi tylko zaszyfrowany,
 * więc bez szyfrogramu (klucz pokoju się pobiera) nie ma go jeszcze na serwerze.
 */
export const samePendingCopy = (local: PendingCopyMessage, server: PendingCopyMessage): boolean => {
  if (!local.author || local.author !== server.author) return false
  if (server.ciphertext || local.ciphertext) return local.ciphertext === server.ciphertext
  return local.type !== 'text' && !!server.body && local.body === server.body
}

/**
 * Wiersz serwera potwierdza najwyżej jedną kopię: pierwszą jeszcze niezużytą,
 * którą `samePendingCopy` uznaje za tę samą wiadomość. Zużycie trafia do `consumed`,
 * więc kopia znika najwyżej raz - dwie wysyłki tej samej treści zostają rozdzielone.
 */
export const takePendingCopy = <T extends PendingCopyMessage>(
  copies: readonly T[],
  server: PendingCopyMessage,
  consumed: Set<string>,
): T | undefined => {
  const copy = copies.find((m) => !consumed.has(m.id) && samePendingCopy(m, server))
  if (copy) consumed.add(copy.id)
  return copy
}
