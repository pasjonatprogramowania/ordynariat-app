/**
 * Typy kolejki zapisów offline (ADR-0005 § 4).
 *
 * Operacja trafia do IndexedDB razem z kluczem idempotencji, więc ponowienie
 * po timeoucie nie tworzy duplikatu po stronie serwera.
 */
import type { Result } from '@ordynariat/shared'

export type WriteKind =
  | 'registration.submit'
  | 'participant.update'
  | 'chat.message.send'
  | 'chat.reaction.toggle'
  | 'chat.poll.vote'
  | 'chat.poll.create'

/** `failed` wymaga decyzji użytkownika - nie ponawiamy w tle. */
export type WriteState = 'queued' | 'failed'

export interface QueuedWrite {
  id: string
  kind: WriteKind
  payload: unknown
  idempotencyKey: string
  /** Konto, do którego wpis należy; `anon` dla zapisu bez logowania. */
  ownerId?: string
  createdAt: string
  attempts: number
  lastError: string | null
  state: WriteState
  /** ISO 8601 - najbliższy moment, w którym wolno ponowić (backoff). */
  nextAttemptAt: string | null
}

export interface EnqueueInput {
  kind: WriteKind
  payload: unknown
  ownerId?: string
  /** Klucz można podać z góry, gdy bezpośrednia próba już poszła do serwera. */
  idempotencyKey?: string
}

export interface FlushFailure {
  id: string
  reason: string
}

export interface FlushReport {
  sent: number
  remaining: number
  failed: ReadonlyArray<FlushFailure>
}

export type WriteSender = (write: QueuedWrite) => Promise<Result<unknown>>
