/**
 * Repozytorium czatu (ADR-0048) - pokoje, wiadomości, reakcje, ankiety.
 * Operacje zwracają Result<T>, bez wyjątków do UI.
 */
import {
  API_UPLOAD_TIMEOUT_MS,
  COLLECTIONS,
  toChatDirectoryResponse,
  toChatMessage,
  toChatMentionGroup,
  toChatPin,
  toChatPoll,
  toChatPollVote,
  toChatReaction,
  toChatRoom,
  toChatRoomPref,
} from '@ordynariat/shared'
import type {
  ChatDirectoryResponse,
  ChatMessage,
  ChatMentionGroup,
  ChatPin,
  ChatPinKind,
  ChatPoll,
  ChatPollVote,
  ChatReaction,
  ChatRoom,
  ChatRoomColor,
  ChatRoomPref,
  Paginated,
  Result,
} from '@ordynariat/shared'
import type { PocketBaseClient } from '../client.js'
import { fail, ok, toAppError } from '../result.js'
import { ChatAttendanceRepository } from './attendanceRepo.js'

const esc = (v: string): string => String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')

const decodeOne = <T>(map: (r: unknown) => Result<T>, r: unknown): T | null => {
  const res = map(r)
  return res.ok ? res.data : null
}

/** Nagłówki idempotencji: ten sam klucz w pierwszej próbie i w ponowieniu z kolejki (#756). */
const idempotencyOptions = (key?: string): { headers?: Record<string, string> } =>
  key ? { headers: { 'X-Idempotency-Key': key } } : {}

/**
 * Powtórzony klucz idempotencji: serwer oddaje tylko `id` wcześniej zapisanego wiersza
 * (hook idempotencji), więc dociągamy cały rekord - jak `sendText` (#810).
 */
const fetchRepeatedRow = async (
  client: PocketBaseClient,
  collection: string,
  raw: unknown,
): Promise<unknown> => {
  if (typeof raw !== 'object' || raw === null || 'room' in raw || !('id' in raw)) return raw
  const { id } = raw
  return typeof id === 'string' ? client.view<unknown>(collection, id) : raw
}

export class ChatRoomsRepository {
  constructor(private readonly client: PocketBaseClient) {}

  async listByPilgrimage(pilgrimageId: string): Promise<Result<ChatRoom[]>> {
    try {
      const res = await this.client.list<unknown>(COLLECTIONS.chatRooms, {
        query: {
          filter: `pilgrimage = "${esc(pilgrimageId)}"`,
          sort: '-last_message_at,-updated',
          perPage: '50',
        },
      })
      const items = res.items.map((r) => decodeOne(toChatRoom, r)).filter((x): x is ChatRoom => x !== null)
      return ok(items)
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  async get(roomId: string): Promise<Result<ChatRoom>> {
    try {
      const raw = await this.client.view<unknown>(COLLECTIONS.chatRooms, roomId)
      const res = toChatRoom(raw)
      return res.ok ? res : fail(res.error)
    } catch (e) {
      return fail(toAppError(e))
    }
  }
}

/** Treść zaszyfrowana po stronie klienta (ADR-0060); serwer przyjmuje tylko szyfrogram. */
export interface ChatCipherInput {
  ciphertext: string
  iv: string
  keyVersion: number
}

export class ChatMessagesRepository {
  constructor(private readonly client: PocketBaseClient) {}

  async list(
    roomId: string,
    options: { page?: number; perPage?: number; before?: string } = {},
  ): Promise<Result<Paginated<ChatMessage>>> {
    try {
      const page = options.page ?? 1
      const perPage = options.perPage ?? 30
      let filter = `room = "${esc(roomId)}"`
      // #715: PocketBase trzyma `created` jako tekst ze spacją, a klient liczy daty w ISO (`T`).
      // Tekstowe porównanie z `T` łapie cały dzień - normalizujemy do postaci serwera.
      const before = options.before?.replace('T', ' ')
      if (before) filter += ` && created < "${esc(before)}"`
      const res = await this.client.list<unknown>(COLLECTIONS.chatMessages, {
        query: {
          filter,
          sort: '-created',
          page: String(page),
          perPage: String(perPage),
        },
      })
      const items = res.items
        .map((r) => decodeOne(toChatMessage, r))
        .filter((x): x is ChatMessage => x !== null)
      return ok({
        page: res.page,
        perPage: res.perPage,
        totalItems: res.totalItems,
        totalPages: res.totalPages,
        items,
      })
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  async sendText(input: {
    room: string
    /** Ignorowane, gdy podano `cipher` — jawna treść nigdy nie opuszcza urządzenia. */
    body?: string
    cipher?: ChatCipherInput
    pilgrimage: string
    group?: string
    replyTo?: string
    mentions?: string[]
    /** Klucz pierwszej próby - ponowienie z kolejki użyje tego samego (#756). */
    idempotencyKey?: string
  }): Promise<Result<ChatMessage>> {
    try {
      const payload: Record<string, unknown> = {
        room: input.room,
        body: input.cipher ? '' : (input.body ?? ''),
        ...(input.cipher
          ? { ciphertext: input.cipher.ciphertext, iv: input.cipher.iv, key_version: input.cipher.keyVersion }
          : {}),
        type: 'text',
        pilgrimage: input.pilgrimage,
        group: input.group || '',
        author_name: '', // hook nadpisze
      }
      if (input.replyTo) payload.reply_to = input.replyTo
      if (input.mentions && input.mentions.length > 0) payload.mentions = input.mentions
      const raw = await this.client.create<unknown>(
        COLLECTIONS.chatMessages,
        payload,
        idempotencyOptions(input.idempotencyKey),
      )
      // Na powtórzony klucz serwer oddaje samo id zapisanego wcześniej wiersza (hook idempotencji).
      const { id, room } = (raw ?? {}) as { id?: string; room?: string }
      const row = id && !room ? await this.client.view<unknown>(COLLECTIONS.chatMessages, id) : raw
      const res = toChatMessage(row)
      return res.ok ? res : fail(res.error)
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  async sendWithFiles(input: {
    room: string
    body: string
    cipher?: ChatCipherInput
    type: 'image' | 'video' | 'audio' | 'file'
    pilgrimage: string
    group?: string
    files: File[]
    replyTo?: string
    mentions?: string[]
  }): Promise<Result<ChatMessage>> {
    try {
      const form = new FormData()
      form.append('room', input.room)
      form.append('body', input.cipher ? '' : input.body || '')
      if (input.cipher) {
        form.append('ciphertext', input.cipher.ciphertext)
        form.append('iv', input.cipher.iv)
        form.append('key_version', String(input.cipher.keyVersion))
      }
      form.append('type', input.type)
      form.append('pilgrimage', input.pilgrimage)
      form.append('group', input.group || '')
      form.append('author_name', '')
      if (input.replyTo) form.append('reply_to', input.replyTo)
      if (input.mentions && input.mentions.length > 0) {
        form.append('mentions', JSON.stringify(input.mentions))
      }
      for (const f of input.files) form.append('attachments', f, f.name)
      const raw = await this.client.create<unknown>(COLLECTIONS.chatMessages, form, {
        timeout: API_UPLOAD_TIMEOUT_MS,
      })
      const res = toChatMessage(raw)
      return res.ok ? res : fail(res.error)
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  async sendPollMessage(input: {
    room: string
    body: string
    pollId: string
    pilgrimage: string
    group?: string
    /** Klucz pierwszej próby - ponowienie z kolejki użyje tego samego (#756). */
    idempotencyKey?: string
  }): Promise<Result<ChatMessage>> {
    try {
      const raw = await this.client.create<unknown>(
        COLLECTIONS.chatMessages,
        {
          room: input.room,
          body: input.body,
          type: 'poll',
          poll: input.pollId,
          pilgrimage: input.pilgrimage,
          group: input.group || '',
        },
        idempotencyOptions(input.idempotencyKey),
      )
      const row = await fetchRepeatedRow(this.client, COLLECTIONS.chatMessages, raw)
      const res = toChatMessage(row)
      return res.ok ? res : fail(res.error)
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  /** ADR-0063: nagrobek przez endpoint (twarde DELETE jest zabronione). */
  async remove(messageId: string): Promise<Result<void>> {
    try {
      await this.client.post<unknown>(
        `/api/ordynariat/chat/messages/${encodeURIComponent(messageId)}/delete`,
        {},
      )
      return ok(undefined)
    } catch (e) {
      return fail(toAppError(e))
    }
  }
}

export class ChatReactionsRepository {
  constructor(private readonly client: PocketBaseClient) {}

  async listByMessage(messageId: string): Promise<Result<ChatReaction[]>> {
    try {
      const res = await this.client.list<unknown>(COLLECTIONS.chatReactions, {
        query: { filter: `message = "${esc(messageId)}"`, perPage: '200' },
      })
      const items = res.items
        .map((r) => decodeOne(toChatReaction, r))
        .filter((x): x is ChatReaction => x !== null)
      return ok(items)
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  async toggle(messageId: string, emoji: string, userId: string): Promise<Result<{ added: boolean }>> {
    try {
      // sprawdź czy istnieje
      const existing = await this.client.list<unknown>(COLLECTIONS.chatReactions, {
        query: {
          filter: `message = "${esc(messageId)}" && user = "${esc(userId)}" && emoji = "${esc(emoji)}"`,
          perPage: '1',
        },
      })
      if (existing.items.length > 0) {
        const id = (existing.items[0] as { id?: string }).id
        if (id) await this.client.remove(COLLECTIONS.chatReactions, id)
        return ok({ added: false })
      }
      await this.client.create(COLLECTIONS.chatReactions, { message: messageId, user: userId, emoji })
      return ok({ added: true })
    } catch (e) {
      return fail(toAppError(e))
    }
  }
}

export class ChatPollsRepository {
  constructor(private readonly client: PocketBaseClient) {}

  async get(pollId: string): Promise<Result<ChatPoll>> {
    try {
      const raw = await this.client.view<unknown>(COLLECTIONS.chatPolls, pollId)
      const res = toChatPoll(raw)
      return res.ok ? res : fail(res.error)
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  async create(input: {
    room: string
    question: string
    options: { id: string; label: string }[]
    multi?: boolean
    /** Klucz pierwszej próby - ponowienie z kolejki użyje tego samego (#756). */
    idempotencyKey?: string
  }): Promise<Result<ChatPoll>> {
    try {
      const raw = await this.client.create<unknown>(
        COLLECTIONS.chatPolls,
        {
          room: input.room,
          question: input.question,
          options: input.options,
          multi: !!input.multi,
        },
        idempotencyOptions(input.idempotencyKey),
      )
      const row = await fetchRepeatedRow(this.client, COLLECTIONS.chatPolls, raw)
      const res = toChatPoll(row)
      return res.ok ? res : fail(res.error)
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  async votes(pollId: string): Promise<Result<ChatPollVote[]>> {
    try {
      const res = await this.client.list<unknown>(COLLECTIONS.chatPollVotes, {
        query: { filter: `poll = "${esc(pollId)}"`, perPage: '500' },
      })
      const items = res.items
        .map((r) => decodeOne(toChatPollVote, r))
        .filter((x): x is ChatPollVote => x !== null)
      return ok(items)
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  async vote(
    pollId: string,
    optionId: string,
    userId: string,
    idempotencyKey?: string,
  ): Promise<Result<void>> {
    try {
      await this.client.create(
        COLLECTIONS.chatPollVotes,
        { poll: pollId, option_id: optionId, user: userId },
        idempotencyOptions(idempotencyKey),
      )
      return ok(undefined)
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  async unvote(pollId: string, optionId: string, userId: string): Promise<Result<void>> {
    try {
      const existing = await this.client.list<unknown>(COLLECTIONS.chatPollVotes, {
        query: {
          filter: `poll = "${esc(pollId)}" && user = "${esc(userId)}" && option_id = "${esc(optionId)}"`,
          perPage: '1',
        },
      })
      if (existing.items.length > 0) {
        const id = (existing.items[0] as { id?: string }).id
        if (id) await this.client.remove(COLLECTIONS.chatPollVotes, id)
      }
      return ok(undefined)
    } catch (e) {
      return fail(toAppError(e))
    }
  }
}

/** ADR-0063: grupy wzmianek pokoju (`@tag`); zapis tylko sztab (hook po stronie serwera). */
export class ChatMentionGroupsRepository {
  constructor(private readonly client: PocketBaseClient) {}

  async listByRoom(roomId: string): Promise<Result<ChatMentionGroup[]>> {
    try {
      const res = await this.client.list<unknown>(COLLECTIONS.chatMentionGroups, {
        query: { filter: `room = "${esc(roomId)}"`, sort: 'tag', perPage: '100' },
      })
      return ok(
        res.items
          .map((r) => decodeOne(toChatMentionGroup, r))
          .filter((x): x is ChatMentionGroup => x !== null),
      )
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  async create(input: { room: string; tag: string; members: string[] }): Promise<Result<ChatMentionGroup>> {
    try {
      const raw = await this.client.create<unknown>(COLLECTIONS.chatMentionGroups, input)
      const res = toChatMentionGroup(raw)
      return res.ok ? res : fail(res.error)
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  async remove(groupId: string): Promise<Result<void>> {
    try {
      await this.client.remove(COLLECTIONS.chatMentionGroups, groupId)
      return ok(undefined)
    } catch (e) {
      return fail(toAppError(e))
    }
  }
}

export class ChatPinsRepository {
  constructor(private readonly client: PocketBaseClient) {}

  async listByRoom(roomId: string): Promise<Result<ChatPin[]>> {
    try {
      const res = await this.client.list<unknown>(COLLECTIONS.chatPins, {
        query: {
          filter: `room = "${esc(roomId)}"`,
          sort: '-created',
          perPage: '50',
        },
      })
      const items = res.items.map((r) => decodeOne(toChatPin, r)).filter((x): x is ChatPin => x !== null)
      return ok(items)
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  async create(input: {
    room: string
    message?: string
    kind: ChatPinKind
    title?: string
    body: string
    mapPoint?: string
    expiresAt?: string
    eventAt?: string
  }): Promise<Result<ChatPin>> {
    try {
      const payload: Record<string, unknown> = {
        room: input.room,
        kind: input.kind,
        body: input.body,
      }
      if (input.message) payload.message = input.message
      if (input.title) payload.title = input.title
      if (input.mapPoint) payload.map_point = input.mapPoint
      if (input.expiresAt) payload.expires_at = input.expiresAt
      if (input.eventAt) payload.event_at = input.eventAt
      const raw = await this.client.create<unknown>(COLLECTIONS.chatPins, payload)
      const res = toChatPin(raw)
      return res.ok ? res : fail(res.error)
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  async update(
    pinId: string,
    input: {
      kind?: ChatPinKind
      title?: string
      body?: string
      mapPoint?: string | null
      expiresAt?: string | null
      eventAt?: string | null
    },
  ): Promise<Result<ChatPin>> {
    try {
      const payload: Record<string, unknown> = {}
      if (input.kind !== undefined) payload.kind = input.kind
      if (input.title !== undefined) payload.title = input.title
      if (input.body !== undefined) payload.body = input.body
      if (input.mapPoint !== undefined) payload.map_point = input.mapPoint ?? ''
      if (input.expiresAt !== undefined) payload.expires_at = input.expiresAt ?? ''
      if (input.eventAt !== undefined) payload.event_at = input.eventAt ?? ''
      const raw = await this.client.update<unknown>(COLLECTIONS.chatPins, pinId, payload)
      const res = toChatPin(raw)
      return res.ok ? res : fail(res.error)
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  async remove(pinId: string): Promise<Result<void>> {
    try {
      await this.client.remove(COLLECTIONS.chatPins, pinId)
      return ok(undefined)
    } catch (e) {
      return fail(toAppError(e))
    }
  }
}

export class ChatRoomPrefsRepository {
  constructor(private readonly client: PocketBaseClient) {}

  async listByUser(userId: string): Promise<Result<ChatRoomPref[]>> {
    try {
      const res = await this.client.list<unknown>(COLLECTIONS.chatRoomPrefs, {
        query: {
          filter: `user = "${esc(userId)}"`,
          perPage: '200',
        },
      })
      const items = res.items
        .map((r) => decodeOne(toChatRoomPref, r))
        .filter((x): x is ChatRoomPref => x !== null)
      return ok(items)
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  async upsertPrefs(
    roomId: string,
    userId: string,
    patch: { muted?: boolean; folder?: string; color?: ChatRoomColor | '' },
  ): Promise<Result<ChatRoomPref>> {
    try {
      const existing = await this.client.list<unknown>(COLLECTIONS.chatRoomPrefs, {
        query: {
          filter: `room = "${esc(roomId)}" && user = "${esc(userId)}"`,
          perPage: '1',
        },
      })
      const firstId = existing.items.length > 0 ? (existing.items[0] as { id?: string }).id : undefined
      const payload: Record<string, unknown> = {}
      if (patch.muted !== undefined) payload.muted = patch.muted
      if (patch.folder !== undefined) payload.folder = patch.folder
      if (patch.color !== undefined) payload.color = patch.color
      const raw = firstId
        ? await this.client.update<unknown>(COLLECTIONS.chatRoomPrefs, firstId, payload)
        : await this.client.create<unknown>(COLLECTIONS.chatRoomPrefs, {
            room: roomId,
            user: userId,
            muted: false,
            ...payload,
          })
      const res = toChatRoomPref(raw)
      return res.ok ? res : fail(res.error)
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  async setMuted(roomId: string, userId: string, muted: boolean): Promise<Result<ChatRoomPref>> {
    return this.upsertPrefs(roomId, userId, { muted })
  }
}

export class ChatDirectoryRepository {
  constructor(private readonly client: PocketBaseClient) {}

  async list(pilgrimageId: string): Promise<Result<ChatDirectoryResponse>> {
    try {
      const raw = await this.client.get<unknown>(
        `/api/ordynariat/chat/directory?pilgrimage=${encodeURIComponent(pilgrimageId)}`,
      )
      const res = toChatDirectoryResponse(raw)
      return res.ok ? res : fail(res.error)
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  async openDirect(pilgrimageId: string, recipientUserId: string): Promise<Result<ChatRoom>> {
    try {
      const raw = await this.client.post<unknown>('/api/ordynariat/chat/direct', {
        pilgrimageId,
        recipientUserId,
      })
      const res = toChatRoom(raw)
      return res.ok ? res : fail(res.error)
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  /** Zaklada (lub odnajduje) czat grupy - dla sztabu i opiekuna grupy. */
  async openGroupRoom(groupId: string): Promise<Result<ChatRoom>> {
    try {
      const raw = await this.client.post<unknown>('/api/ordynariat/chat/rooms', { group: groupId })
      const res = toChatRoom(raw)
      return res.ok ? res : fail(res.error)
    } catch (e) {
      return fail(toAppError(e))
    }
  }

  async shareHistory(
    roomId: string,
    input: { recipientName?: string; limit?: number } = {},
  ): Promise<Result<{ ok: boolean; messageId: string; count: number }>> {
    try {
      const res = await this.client.post<{ ok: boolean; messageId: string; count: number }>(
        `/api/ordynariat/chat/rooms/${encodeURIComponent(roomId)}/share-history`,
        input,
      )
      return ok(res)
    } catch (e) {
      return fail(toAppError(e))
    }
  }
}

export class ChatGroupsRepository {
  constructor(private readonly client: PocketBaseClient) {}

  /**
   * Nowa podgrupa pielgrzymki (ADR-0053) - admin lub opiekun pielgrzymki.
   * Pokój czatu tworzy serwerowy hook po zapisie grupy.
   */
  async create(
    pilgrimageId: string,
    name: string,
  ): Promise<Result<{ id: string; name: string; pilgrimage: string; color?: string }>> {
    try {
      const res = await this.client.post<{
        id: string
        name: string
        pilgrimage: string
        color?: string
      }>('/api/ordynariat/chat/groups', { pilgrimage: pilgrimageId, name })
      return ok(res)
    } catch (e) {
      return fail(toAppError(e))
    }
  }
}

export class ChatRoomMembersRepository {
  constructor(private readonly client: PocketBaseClient) {}

  /** Dopisanie osób z pielgrzymki do grupy pokoju (ADR-0053). */
  async add(roomId: string, userIds: string[]): Promise<Result<{ updated: number }>> {
    try {
      const res = await this.client.post<{ updated: number }>(
        `/api/ordynariat/chat/rooms/${encodeURIComponent(roomId)}/members`,
        { userIds },
      )
      return ok(res)
    } catch (e) {
      return fail(toAppError(e))
    }
  }
}

export interface ChatRepositories {
  rooms: ChatRoomsRepository
  messages: ChatMessagesRepository
  reactions: ChatReactionsRepository
  polls: ChatPollsRepository
  pins: ChatPinsRepository
  mentionGroups: ChatMentionGroupsRepository
  prefs: ChatRoomPrefsRepository
  directory: ChatDirectoryRepository
  attendance: ChatAttendanceRepository
  groups: ChatGroupsRepository
  members: ChatRoomMembersRepository
}

export const createChatRepositories = (client: PocketBaseClient): ChatRepositories => ({
  rooms: new ChatRoomsRepository(client),
  messages: new ChatMessagesRepository(client),
  reactions: new ChatReactionsRepository(client),
  polls: new ChatPollsRepository(client),
  pins: new ChatPinsRepository(client),
  mentionGroups: new ChatMentionGroupsRepository(client),
  prefs: new ChatRoomPrefsRepository(client),
  directory: new ChatDirectoryRepository(client),
  attendance: new ChatAttendanceRepository(client),
  groups: new ChatGroupsRepository(client),
  members: new ChatRoomMembersRepository(client),
})
