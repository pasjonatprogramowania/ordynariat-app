/**
 * Kolejka zapisów offline aplikacji pielgrzyma - jedno miejsce, w którym
 * operacje z kolejki trafiają do repozytoriów z nagłówkiem idempotencji.
 */
import {
  createWriteQueue,
  fail,
  ok,
  toAppError,
  type CipherFields,
  type QueuedWrite,
} from '@ordynariat/api-client'
import {
  participantEditSchema,
  registrationFormSchema,
  toRawParticipant,
  toRawParticipantEdit,
  type Result,
} from '@ordynariat/shared'
import { messageReencrypt } from '@/app/messageReencrypt'
import { isOwnWrite } from '@/app/queueOwner'
import { sessionClient, useSessionStore } from '@/stores/session'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const invalid = (message: string): Result<never> => fail({ kind: 'validation', message, retryable: false })

const esc = (value: string): string => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')

/**
 * Wiersz zapisany przez pierwszą próbę, której odpowiedź zginęła: ponowienie nie może
 * trafić w unikalny indeks ani w blokadę drugiego głosu. Błąd sprawdzenia zostaje błędem
 * zapisu (sieć -> ponowialny), a wpis kolejki czeka na następną próbę.
 * Cofnięcie potrzebuje wszystkich własnych wierszy (stare duplikaty), reszta tylko jednego.
 */
const findExisting = (client: typeof sessionClient, collection: string, filter: string, perPage = '1') =>
  client.list<{ id: string }>(collection, { query: { filter, perPage } })

/** Cofnięcie kasuje własne wiersze; 404 znaczy, że wiersza już nie ma - to sukces. */
const removeRows = async (
  client: typeof sessionClient,
  collection: string,
  rows: { id: string }[],
): Promise<void> => {
  for (const row of rows) {
    try {
      await client.remove(collection, row.id)
    } catch (error) {
      if (!isRecord(error) || error.status !== 404) throw error
    }
  }
}

const waitsForOwner = (): Result<never> =>
  fail({
    kind: 'unauthorized',
    message: 'Zapis czeka na zalogowanie osoby, która go zrobiła.',
    retryable: false,
  })

export const sendQueuedWrite = async (write: QueuedWrite): Promise<Result<unknown>> => {
  const { userId } = useSessionStore()
  // #768: na jednym telefonie mogło zmienić się konto. 401 zostawia wpis w kolejce bez zużycia
  // próby - czeka na zalogowanie osoby, która go zrobiła. Starszego niż 7 dni
  // kolejka nie wyśle, tylko go usunie przy najbliższym przebiegu.
  if (!isOwnWrite(write, userId)) return waitsForOwner()
  const client = sessionClient
  const headers = { 'X-Idempotency-Key': write.idempotencyKey }

  try {
    if (write.kind === 'participant.update') {
      if (!isRecord(write.payload) || typeof write.payload.id !== 'string') {
        return invalid('Nieprawidłowe dane operacji w kolejce.')
      }
      const patch = participantEditSchema.safeParse(write.payload.patch ?? {})
      if (!patch.success) return invalid('Nieprawidłowe dane do zapisu.')
      return ok(
        await client.update('participants', write.payload.id, toRawParticipantEdit(patch.data), { headers }),
      )
    }

    if (write.kind === 'chat.message.send') {
      if (!isRecord(write.payload) || typeof write.payload.room !== 'string') {
        return invalid('Nieprawidłowe dane wiadomości w kolejce.')
      }
      const { payload } = write
      const room = write.payload.room
      // ADR-0060: w kolejce jest już szyfrogram, nie tekst.
      const cipher: CipherFields | null =
        typeof payload.ciphertext === 'string' && payload.ciphertext
          ? {
              ciphertext: payload.ciphertext,
              iv: typeof payload.iv === 'string' ? payload.iv : '',
              keyVersion: typeof payload.key_version === 'number' ? payload.key_version : 0,
            }
          : null
      const post = (fields: CipherFields | null): Promise<unknown> =>
        client.create(
          'chat_messages',
          {
            room,
            body: typeof payload.body === 'string' ? payload.body : '',
            ...(fields
              ? { ciphertext: fields.ciphertext, iv: fields.iv, key_version: fields.keyVersion }
              : {}),
            type: typeof payload.type === 'string' ? payload.type : 'text',
            pilgrimage: typeof payload.pilgrimage === 'string' ? payload.pilgrimage : '',
            group: typeof payload.group === 'string' ? payload.group : '',
            ...(typeof payload.reply_to === 'string' && payload.reply_to
              ? { reply_to: payload.reply_to }
              : {}),
            ...(Array.isArray(payload.mentions) ? { mentions: payload.mentions } : {}),
            author_name: '',
          },
          { headers },
        )
      let saved: unknown
      try {
        saved = await post(cipher)
      } catch (error) {
        if (!cipher || !messageReencrypt.run || !isRecord(error) || error.status !== 400) throw error
        // #800: klucz pokoju mógł się zmienić, gdy wiadomość czekała. Ten sam klucz idempotencji
        // pilnuje, żeby nowy szyfrogram nie utworzył drugiej wiadomości.
        const fresh = await messageReencrypt.run(room, cipher, write.idempotencyKey)
        if (useSessionStore().userId !== userId) return waitsForOwner()
        if (!fresh.ok) return fresh
        if (!fresh.data) throw error
        saved = await post(fresh.data)
      }
      // Powtórzony klucz też oddaje id: czat dowiaduje się, pod którym wierszem jest wiadomość (#763).
      if (isRecord(saved) && typeof saved.id === 'string') {
        for (const listener of messageListeners) listener(write.idempotencyKey, saved.id)
      }
      return ok(saved)
    }

    if (write.kind === 'chat.reaction.toggle') {
      if (
        !isRecord(write.payload) ||
        typeof write.payload.message !== 'string' ||
        typeof write.payload.emoji !== 'string'
      ) {
        return invalid('Nieprawidłowe dane reakcji w kolejce.')
      }
      const undo = write.payload.undo === true
      // Pierwsza próba online mogła zapisać reakcję, ale nie zdążyć z odpowiedzią —
      // wtedy ponowienie nie może trafić w unikalny indeks (message, user, emoji).
      const existing = await findExisting(
        client,
        'chat_reactions',
        `message = "${esc(write.payload.message)}" && user = "${esc(userId ?? '')}" && emoji = "${esc(write.payload.emoji)}"`,
        undo ? '500' : '1',
      )
      if (undo) {
        await removeRows(client, 'chat_reactions', existing.items)
        return ok(undefined)
      }
      if (existing.items.length > 0) return ok({ deduplicated: true })
      return ok(
        await client.create(
          'chat_reactions',
          { message: write.payload.message, user: userId ?? '', emoji: write.payload.emoji },
          { headers },
        ),
      )
    }

    if (write.kind === 'chat.poll.vote') {
      if (
        !isRecord(write.payload) ||
        typeof write.payload.poll !== 'string' ||
        typeof write.payload.optionId !== 'string'
      ) {
        return invalid('Nieprawidłowe dane głosu w kolejce.')
      }
      const undo = write.payload.undo === true
      // Głos mógł już zostać policzony, a odpowiedź zginąć. W ankiecie jednokrotnego wyboru
      // drugi POST dostaje 400 („Możesz oddać tylko jeden głos.”) przed sprawdzeniem klucza -
      // kolejność hooków w PocketBase nie jest stała - więc istniejący głos kończy zapis.
      const existing = await findExisting(
        client,
        'chat_poll_votes',
        `poll = "${esc(write.payload.poll)}" && user = "${esc(userId ?? '')}" && option_id = "${esc(write.payload.optionId)}"`,
        undo ? '500' : '1',
      )
      if (undo) {
        await removeRows(client, 'chat_poll_votes', existing.items)
        return ok(undefined)
      }
      if (existing.items.length > 0) return ok({ deduplicated: true })
      return ok(
        await client.create(
          'chat_poll_votes',
          { poll: write.payload.poll, option_id: write.payload.optionId, user: userId ?? '' },
          { headers },
        ),
      )
    }

    if (write.kind === 'chat.poll.create') {
      if (
        !isRecord(write.payload) ||
        typeof write.payload.room !== 'string' ||
        typeof write.payload.question !== 'string' ||
        !Array.isArray(write.payload.options)
      ) {
        return invalid('Nieprawidłowe dane ankiety w kolejce.')
      }
      const poll = (await client.create(
        'chat_polls',
        {
          room: write.payload.room,
          question: write.payload.question,
          options: write.payload.options,
          multi: !!write.payload.multi,
          author: userId ?? '',
        },
        { headers },
      )) as { id?: string }
      if (poll && typeof poll.id === 'string') {
        await client.create(
          'chat_messages',
          {
            room: write.payload.room,
            body: write.payload.question,
            type: 'poll',
            poll: poll.id,
            pilgrimage: typeof write.payload.pilgrimage === 'string' ? write.payload.pilgrimage : '',
            group: typeof write.payload.group === 'string' ? write.payload.group : '',
            author_name: '',
          },
          { headers },
        )
      }
      return ok(poll)
    }

    const registration = registrationFormSchema.safeParse(write.payload)
    if (!registration.success) return invalid('Nieprawidłowe dane zapisu na pielgrzymkę.')
    const consentVersion =
      isRecord(write.payload) && typeof write.payload.consentVersion === 'string'
        ? write.payload.consentVersion
        : undefined
    const payloadUserId =
      isRecord(write.payload) && typeof write.payload.userId === 'string' ? write.payload.userId : undefined
    return ok(
      await client.create(
        'participants',
        toRawParticipant({
          ...registration.data,
          consentVersion,
          userId: payloadUserId ?? userId ?? undefined,
        }),
        { headers },
      ),
    )
  } catch (error) {
    // 409 z hooka idempotencji: wiersz klucza istnieje, ale bez record_id - pierwsze żądanie
    // z tym kluczem może jeszcze trwać. Sukces usuwałby wpis z kolejki, zanim wiadomo, czy
    // rekord powstał; po backoffie dostaniemy 200 z id (tamto się udało) albo klucz będzie
    // usunięty i zapis powstanie (tamto padło). Trwały 409 zostaje widocznym błędem.
    if (isRecord(error) && error.status === 409) {
      return fail({
        ...toAppError(error),
        message: 'Nie wiadomo jeszcze, czy zapis dotarł na serwer.',
        retryable: true,
      })
    }
    return fail(toAppError(error))
  }
}

export const writeQueue = createWriteQueue(sendQueuedWrite)

type MessageSentListener = (idempotencyKey: string, messageId: string) => void
const messageListeners = new Set<MessageSentListener>()

/** Zgłasza id wiersza, pod którym serwer ma wiadomość wysłaną z kolejki. */
export const onQueuedMessageSent = (listener: MessageSentListener): void => {
  messageListeners.add(listener)
}

/**
 * Bramka startu (A-04): kolejka nie może wysłać zapisu przed
 * `session.restore()`, bo request poleciałby bez `Authorization`.
 * `initAppData` woła `markSessionReady()` zaraz po odtworzeniu sesji.
 */
let sessionReady = false

export const markSessionReady = (): void => {
  sessionReady = true
}

export const isSessionReady = (): boolean => sessionReady
