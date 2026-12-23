import type { CipherFields } from '@ordynariat/api-client'
import type { Result } from '@ordynariat/shared'

/**
 * #800: wiadomość czekająca w kolejce może mieć szyfrogram sprzed zmiany klucza pokoju.
 * Klucze zna tylko magazyn czatu, więc to on wstawia tu funkcję, a kolejka ją wywołuje.
 * `null` = klucz się nie zmienił, odmowa serwera miała inny powód.
 */
type Reencrypt = (
  room: string,
  old: CipherFields,
  idempotencyKey: string,
) => Promise<Result<CipherFields | null>>

export const messageReencrypt: { run: Reencrypt | null } = { run: null }
