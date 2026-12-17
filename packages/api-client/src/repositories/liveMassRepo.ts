import type { Result } from '@ordynariat/shared'
import type { PocketBaseClient } from '../client.js'
import { fail, ok, toAppError } from '../result.js'

/** Stan transmisji tłumaczenia mszy (ADR-0105). */
export interface LiveMassStatus {
  live: boolean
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
      const res = await this.client.get<{ live?: boolean }>('/api/ordynariat/live-mass/status')
      return ok({ live: res.live === true })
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
