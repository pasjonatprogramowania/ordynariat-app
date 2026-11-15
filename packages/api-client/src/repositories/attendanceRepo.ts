import type { ChatAttendanceCheck, ChatAttendanceEntry, Result } from '@ordynariat/shared'
import type { PocketBaseClient } from '../client.js'
import { fail, ok, toAppError } from '../result.js'

/** Repozytorium sprawdzania obecności (Z-24) - endpointy serwerowe /api/ordynariat/chat/attendance. */
export class ChatAttendanceRepository {
  constructor(private readonly client: PocketBaseClient) {}

  async list(roomId: string): Promise<Result<ChatAttendanceCheck[]>> {
    try {
      const res = await this.client.get<{ items?: ChatAttendanceCheck[] }>(
        `/api/ordynariat/chat/attendance?room=${encodeURIComponent(roomId)}`,
      )
      return ok(res.items ?? [])
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  async create(input: {
    room: string
    title: string
    deadline: string
    userIds: string[]
  }): Promise<Result<ChatAttendanceCheck>> {
    try {
      const raw = await this.client.post<ChatAttendanceCheck>('/api/ordynariat/chat/attendance', input)
      return ok(raw)
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  async confirm(checkId: string, code: string): Promise<Result<ChatAttendanceEntry>> {
    try {
      const raw = await this.client.post<ChatAttendanceEntry>(
        `/api/ordynariat/chat/attendance/${encodeURIComponent(checkId)}/confirm`,
        { code },
      )
      return ok(raw)
    } catch (e) {
      return fail(toAppError(e))
    }
  }
}
