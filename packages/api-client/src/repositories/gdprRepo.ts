/**
 * Repozytorium praw osób (R-04) - eksport, wnioski i dwuetapowe usunięcie konta.
 * Endpointy RODO żyją poza kolekcjami PocketBase, więc używamy `client.get/post`.
 */
import type { DataRequest, DataRequestKind, GdprExport, Result } from '@ordynariat/shared'
import type { PocketBaseClient } from '../client.js'
import { fail, ok, toAppError } from '../result.js'

export interface DeletionRequestResult {
  token: string
  expiresAt: string
}

export interface ExportResult {
  blob: Blob
  filename: string
  recordCount: number
  data: GdprExport
}

const today = (): string => new Date().toISOString().slice(0, 10)

export class GdprRepository {
  constructor(private readonly client: PocketBaseClient) {}

  /** Eksport wyłącznie danych zalogowanego użytkownika (bez tokenów i cudzych rekordów). */
  async exportMyData(): Promise<Result<ExportResult>> {
    try {
      const data = await this.client.get<GdprExport>('/api/ordynariat/gdpr/export')
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const count =
        1 +
        data.participants.length +
        data.favorites.length +
        data.userPoints.length +
        data.pushSubscriptions.length +
        data.accessLogs.length
      return ok({
        blob,
        filename: `ordynariat-moje-dane-${today()}.json`,
        recordCount: count,
        data,
      })
    } catch (error) {
      return fail(toAppError(error))
    }
  }

  /** Krok 1: wniosek o usunięcie konta (przepisanie adresu). */
  async requestDeletion(input: {
    email: string
    confirmText: string
  }): Promise<Result<DeletionRequestResult>> {
    try {
      const response = await this.client.post<DeletionRequestResult>(
        '/api/ordynariat/gdpr/deletion-request',
        input,
      )
      return ok(response)
    } catch (error) {
      return fail(toAppError(error))
    }
  }

  /** Krok 2: potwierdzenie kodem wysłanym na adres konta. */
  async confirmDeletion(input: { token: string; otpCode: string }): Promise<Result<void>> {
    try {
      await this.client.post<void>('/api/ordynariat/gdpr/deletion-confirm', input)
      return ok(undefined)
    } catch (error) {
      return fail(toAppError(error))
    }
  }

  /** Wniosek o inne prawo (sprostowanie, ograniczenie, sprzeciw, dostęp). */
  async requestRight(
    kind: Exclude<DataRequestKind, 'export' | 'erasure'>,
    notes = '',
  ): Promise<Result<DataRequest>> {
    try {
      const response = await this.client.post<{ id: string; dueAt: string }>('/api/ordynariat/gdpr/request', {
        kind,
        notes,
      })
      return ok({
        id: response.id,
        kind,
        receivedAt: new Date().toISOString(),
        dueAt: response.dueAt,
        status: 'open',
      })
    } catch (error) {
      return fail(toAppError(error))
    }
  }

  /** Sprostowanie pól wymagających organizatora - wniosek, nie cicha edycja. */
  async rectify(fields: Record<string, string>): Promise<Result<DataRequest>> {
    return this.requestRight('rectification', JSON.stringify(fields))
  }

  /** Rejestr wniosków (admin) - jeden rejestr dla panelu i użytkownika. */
  async listRequests(): Promise<Result<DataRequest[]>> {
    try {
      const response = await this.client.list<Record<string, unknown>>('data_requests', {
        query: { sort: '-received_at', perPage: 200 },
      })
      const items: DataRequest[] = response.items.map((row: Record<string, unknown>) => ({
        id: String(row.id ?? ''),
        user: typeof row.user === 'string' ? row.user : undefined,
        kind: String(row.kind ?? 'access') as DataRequestKind,
        receivedAt: String(row.received_at ?? ''),
        dueAt: String(row.due_at ?? ''),
        status: String(row.status ?? 'open') as DataRequest['status'],
        evidenceUrl: typeof row.evidence_url === 'string' ? row.evidence_url : undefined,
        notes: typeof row.notes === 'string' ? row.notes : undefined,
      }))
      return ok(items)
    } catch (error) {
      return fail(toAppError(error))
    }
  }
}
