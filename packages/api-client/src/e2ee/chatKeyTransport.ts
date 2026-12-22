/**
 * Transport kluczy czatu E2E na PocketBase (ADR-0060). Serwer dostaje wyłącznie klucze
 * publiczne, zaszyfrowaną kopię klucza prywatnego i opakowane klucze pokoi.
 */
import { COLLECTIONS } from '@ordynariat/shared'
import type { PocketBaseClient } from '../client.js'
import { ApiError, request } from '../http.js'
import type { BackupStatus, ChatKeyTransport, RoomKeyStatus } from './chatE2ee.js'

const esc = (v: string): string => String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')

const AUTO_RECOVERY_PATH = '/api/ordynariat/chat/e2ee/auto-recovery'

/** Znacznik świeżego loginu OTP (sessionStorage) i okno ważności grantu (5 min). */
const FRESH_OTP_KEY = 'ordynariat_fresh_otp_at'
const FRESH_OTP_WINDOW_MS = 5 * 60 * 1000

interface IdRecord {
  id: string
}

/** 4xx i 503 = świadomie niedostępna funkcja serwera (brak KEK, wygasłe OTP, limit prób). */
const isUnavailable = (e: unknown, statuses: readonly number[]): boolean =>
  e instanceof ApiError && statuses.includes(e.status)

export const createChatKeyTransport = (client: PocketBaseClient, userId: string): ChatKeyTransport => {
  const ownFilter = `user = "${esc(userId)}"`

  const findOwn = async <T extends IdRecord>(collection: string): Promise<T | null> => {
    const res = await client.list<T>(collection, { query: { filter: ownFilter, perPage: '1' } })
    return res.items[0] ?? null
  }

  const upsertOwn = async (collection: string, data: Record<string, unknown>): Promise<void> => {
    const existing = await findOwn(collection)
    if (existing) await client.update(collection, existing.id, data)
    else await client.create(collection, { user: userId, ...data })
  }

  return {
    getRoomStatus: (room) =>
      client.get<RoomKeyStatus>(`/api/ordynariat/chat/rooms/${encodeURIComponent(room)}/keys/status`),

    getOwnRoomKey: async (room, version) => {
      const res = await client.list<{ wrapped_key: string }>(COLLECTIONS.chatRoomKeys, {
        query: {
          filter: `${ownFilter} && room = "${esc(room)}" && key_version = ${Number(version)}`,
          perPage: '1',
        },
      })
      return res.items[0]?.wrapped_key ?? null
    },

    createRoomKey: async (input) => {
      try {
        await client.create(COLLECTIONS.chatRoomKeys, {
          room: input.room,
          user: input.user,
          key_version: input.keyVersion,
          wrapped_key: input.wrappedKey,
          epoch_root: input.epochRoot,
        })
        return true
      } catch (e) {
        // 400/403 = reguła serwera (konflikt korzenia, brak członkostwa) — to nie jest awaria sieci.
        if (e instanceof ApiError && (e.status === 400 || e.status === 403)) return false
        throw e
      }
    },

    deleteOwnRoomKeys: async () => {
      const res = await client.list<IdRecord>(COLLECTIONS.chatRoomKeys, {
        query: { filter: ownFilter, perPage: '200' },
      })
      for (const row of res.items) await client.remove(COLLECTIONS.chatRoomKeys, row.id)
    },

    deleteOwnRoomKey: async (room, version) => {
      const res = await client.list<IdRecord>(COLLECTIONS.chatRoomKeys, {
        query: {
          filter: `${ownFilter} && room = "${esc(room)}" && key_version = ${Number(version)}`,
          perPage: '10',
        },
      })
      for (const row of res.items) await client.remove(COLLECTIONS.chatRoomKeys, row.id)
    },

    getPublicKey: async () =>
      (await findOwn<IdRecord & { public_key: string }>(COLLECTIONS.chatUserKeys))?.public_key ?? null,
    publishPublicKey: (publicKey) => upsertOwn(COLLECTIONS.chatUserKeys, { public_key: publicKey }),
    getBackup: async () =>
      (await findOwn<IdRecord & { blob: string }>(COLLECTIONS.chatKeyBackups))?.blob ?? null,
    saveBackup: (blob) => upsertOwn(COLLECTIONS.chatKeyBackups, { blob }),

    sealAutoRecovery: async (payload) => {
      try {
        await client.post(`${AUTO_RECOVERY_PATH}/seal`, { payload })
        return true
      } catch (e) {
        if (isUnavailable(e, [400, 401, 403, 404, 409, 422, 429, 503])) return false
        throw e
      }
    },

    unsealAutoRecovery: async () => {
      // Bez przeglądarki (Node) nie ma znacznika OTP — zachowujemy dotychczasowe wywołanie.
      const hasSession = typeof sessionStorage !== 'undefined'
      let freshOtp = false
      if (hasSession) {
        try {
          const raw = sessionStorage.getItem(FRESH_OTP_KEY)
          const ts = raw === null ? Number.NaN : Number(raw)
          freshOtp =
            raw !== null && raw.trim() !== '' && Number.isFinite(ts) && Date.now() - ts <= FRESH_OTP_WINDOW_MS
        } catch {
          freshOtp = false
        }
        // Brak/nieświeży grant: żądanie dostałoby 403 (fresh_otp_required) i zaśmieciło konsolę.
        if (!freshOtp) return null
      }
      try {
        const res = await client.post<{ payload?: string }>(`${AUTO_RECOVERY_PATH}/unseal`, {})
        if (hasSession) {
          try {
            // Grant OTP jest jednorazowy.
            sessionStorage.removeItem(FRESH_OTP_KEY)
          } catch {
            // zablokowany storage — nic więcej nie da się zrobić
          }
        }
        return res?.payload ?? null
      } catch (e) {
        if (isUnavailable(e, [403, 404, 429, 503])) return null
        throw e
      }
    },

    disableAutoRecovery: async () => {
      await request(client.url, AUTO_RECOVERY_PATH, {
        method: 'DELETE',
        token: client.authToken,
      })
    },

    savePasskeyBackup: (input) =>
      upsertOwn(COLLECTIONS.chatKeyBackups, {
        passkey_blob: input.passkeyBlob,
        passkey_credential_id: input.credentialId,
      }),

    getPasskeyBackup: async () => {
      const row = await findOwn<IdRecord & { passkey_blob?: string; passkey_credential_id?: string }>(
        COLLECTIONS.chatKeyBackups,
      )
      if (!row?.passkey_blob || !row.passkey_credential_id) return null
      return { passkeyBlob: row.passkey_blob, credentialId: row.passkey_credential_id }
    },

    getBackupStatus: async (): Promise<BackupStatus> => {
      const row = await findOwn<
        IdRecord & { blob?: string; passkey_blob?: string; auto_recovery_enabled?: boolean }
      >(COLLECTIONS.chatKeyBackups)
      return {
        hasBackup: Boolean(row?.blob),
        autoRecoveryEnabled: row?.auto_recovery_enabled === true,
        hasPasskey: Boolean(row?.passkey_blob),
      }
    },
  }
}
