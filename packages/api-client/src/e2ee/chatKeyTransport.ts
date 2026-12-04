/**
 * Transport kluczy czatu E2E na PocketBase (ADR-0060). Serwer dostaje wyłącznie klucze
 * publiczne, zaszyfrowaną kopię klucza prywatnego i opakowane klucze pokoi.
 */
import { COLLECTIONS } from '@ordynariat/shared'
import type { PocketBaseClient } from '../client.js'
import { ApiError } from '../http.js'
import type { ChatKeyTransport, RoomKeyStatus } from './chatE2ee.js'

const esc = (v: string): string => String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')

interface IdRecord {
  id: string
}

export const createChatKeyTransport = (client: PocketBaseClient, userId: string): ChatKeyTransport => {
  const ownFilter = `user = "${esc(userId)}"`

  const findOwn = async <T extends IdRecord>(collection: string): Promise<T | null> => {
    const res = await client.list<T>(collection, { query: { filter: ownFilter, perPage: '1' } })
    return res.items[0] ?? null
  }

  const upsertOwn = async (collection: string, field: string, value: string): Promise<void> => {
    const existing = await findOwn(collection)
    if (existing) await client.update(collection, existing.id, { [field]: value })
    else await client.create(collection, { user: userId, [field]: value })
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
    publishPublicKey: (publicKey) => upsertOwn(COLLECTIONS.chatUserKeys, 'public_key', publicKey),
    getBackup: async () =>
      (await findOwn<IdRecord & { blob: string }>(COLLECTIONS.chatKeyBackups))?.blob ?? null,
    saveBackup: (blob) => upsertOwn(COLLECTIONS.chatKeyBackups, 'blob', blob),
  }
}
