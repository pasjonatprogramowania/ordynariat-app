import { z } from 'zod'
import type { Result } from '@ordynariat/shared'
import type { PocketBaseClient } from '../client.js'
import { fail, ok, toAppError } from '../result.js'

/** Tryb transmisji ogłaszany słuchaczom (ADR-0107). */
export type LiveMassMode = 'voice' | 'machine'

/** Odpowiedź statusu; nieznane pola traktujemy jak brak transmisji w trybie maszynowym. */
const statusSchema = z.object({
  live: z.boolean().catch(false),
  mode: z.enum(['voice', 'machine']).catch('machine'),
})

/** Stan transmisji tłumaczenia mszy (ADR-0105, ADR-0107). */
export interface LiveMassStatus {
  live: boolean
  mode: LiveMassMode
}

/** Bilet słuchacza: krótkotrwały adres strumienia Icecast. */
export interface LiveMassTicket {
  ticket: string
  streamUrl: string
  expiresAt: string
}

/** Token nadawcy (#663): odpowiedź serwera bez tokenu to błąd, nie pusty token. */
const broadcasterTokenSchema = z.object({
  token: z.string().min(1),
  expiresAt: z.string().min(1),
  mount: z.string().min(1),
})

/**
 * Token nadawcy dla aplikacji nadawcy (tylko admin/superadmin). Sekret równy hasłu:
 * wołający nie zapisuje go w pamięci trwałej, adresie ani logach.
 */
export type LiveMassBroadcasterToken = z.infer<typeof broadcasterTokenSchema>

/** Repozytorium transmisji mszy - endpointy /api/ordynariat/live-mass (ADR-0105). */
export class LiveMassRepository {
  constructor(private readonly client: PocketBaseClient) {}

  async status(): Promise<Result<LiveMassStatus>> {
    try {
      const res = statusSchema.parse(await this.client.get<unknown>('/api/ordynariat/live-mass/status'))
      return ok(res)
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  async ticket(): Promise<Result<LiveMassTicket>> {
    try {
      return ok(await this.client.post<LiveMassTicket>('/api/ordynariat/live-mass/ticket', {}))
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  /** 403 - brak roli admin/superadmin; 503 - brak `LIVE_MASS_SECRET` na serwerze. */
  async broadcasterToken(): Promise<Result<LiveMassBroadcasterToken>> {
    try {
      const res = await this.client.post<unknown>('/api/ordynariat/live-mass/broadcaster-token', {})
      return ok(broadcasterTokenSchema.parse(res))
    } catch (e) {
      return fail(toAppError(e))
    }
  }
}
