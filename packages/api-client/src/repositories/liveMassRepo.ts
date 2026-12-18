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
}
