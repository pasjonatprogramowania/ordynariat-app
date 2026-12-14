import type { ChatStorage, UIMessage } from 'vue-llm'
import { DEVICE_TOOL_NAMES } from './deviceToolNames'
import { clearAssistantSettings } from './settings'

/** Baza IndexedDB asystenta (ADR-0064 pkt 5): historia rozmów i dokumenty RAG. */
export const ASSISTANT_DB = 'ordynariat-assistant'
const STORE = 'conversations'
export const DOCUMENTS_STORE = 'documents'
const DB_VERSION = 2
const MAX_MESSAGES = 200

/** Minimalny magazyn klucz–wartość; w aplikacji IndexedDB, w testach pamięć. */
export interface KeyValue {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<void>
  del(key: string): Promise<void>
  clear(): Promise<void>
}

/** Magazyn w pamięci (testy). */
export function memoryKeyValue(): KeyValue {
  const map = new Map<string, unknown>()
  return {
    get: async (k) => map.get(k),
    set: async (k, v) => void map.set(k, v),
    del: async (k) => void map.delete(k),
    clear: async () => map.clear(),
  }
}

const request = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('idb'))
  })

/** Jedna baza i jedno otwarcie dla historii i dokumentów; każda operacja zamyka bazę. */
export async function withAssistantStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  op: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  if (typeof indexedDB === 'undefined') throw new Error('no-idb')
  const open = indexedDB.open(ASSISTANT_DB, DB_VERSION)
  open.onupgradeneeded = () => {
    const db = open.result
    for (const name of [STORE, DOCUMENTS_STORE]) {
      if (!db.objectStoreNames.contains(name)) db.createObjectStore(name)
    }
  }
  const db = await request(open)
  try {
    return await request(op(db.transaction(storeName, mode).objectStore(storeName)))
  } finally {
    db.close()
  }
}

/** Magazyn IndexedDB historii rozmów. */
export function idbKeyValue(): KeyValue {
  const run = <T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>) =>
    withAssistantStore(STORE, mode, op)
  return {
    get: (k) => run('readonly', (s) => s.get(k)),
    set: async (k, v) => void (await run('readwrite', (s) => s.put(v, k))),
    del: async (k) => void (await run('readwrite', (s) => s.delete(k))),
    clear: async () => void (await run('readwrite', (s) => s.clear())),
  }
}

const isMessage = (v: unknown): v is UIMessage => {
  if (!v || typeof v !== 'object') return false
  const m = v as Record<string, unknown>
  return (
    typeof m.id === 'string' &&
    (m.role === 'user' || m.role === 'assistant' || m.role === 'system') &&
    Array.isArray(m.parts)
  )
}

// Jedna kolejka zapisów: czyszczenie przy wylogowaniu nie wyprzedzi trwającego zapisu historii.
let writes: Promise<void> = Promise.resolve()
let cleanup: Promise<void> = Promise.resolve()
const serial = (op: () => Promise<void>): Promise<void> => {
  writes = writes.then(op).catch(() => {
    /* magazyn jest opcjonalny */
  })
  return writes
}

/** Wyniki narzędzi na urządzeniu nie trafiają do historii, zostaje tekst odpowiedzi (ADR-0077 pkt 2). */
const withoutDeviceResults = (messages: readonly UIMessage[]): UIMessage[] =>
  messages
    .map((message) => ({
      ...message,
      parts: message.parts.filter(
        (part) => !(part.type === 'tool-call' && DEVICE_TOOL_NAMES.includes(part.toolName)),
      ),
    }))
    .filter((message) => message.parts.length > 0)

/** `ChatStorage` dla `useChat`: błąd magazynu nigdy nie przerywa rozmowy. */
export function createAssistantStorage(kv: KeyValue = idbKeyValue()): ChatStorage {
  return {
    async load(id) {
      // Pętla: kolejne czyszczenie mogło zacząć się w trakcie oczekiwania.
      let pending: Promise<void>
      do {
        pending = cleanup
        await pending
      } while (pending !== cleanup)
      try {
        const raw = await kv.get(id)
        return Array.isArray(raw) ? raw.filter(isMessage) : null
      } catch {
        return null
      }
    },
    save(id, messages) {
      // Kopia bez proxy Vue: IndexedDB nie klonuje obiektów reaktywnych.
      const copy: unknown = JSON.parse(JSON.stringify(withoutDeviceResults(messages).slice(-MAX_MESSAGES)))
      return serial(() => kv.set(id, copy))
    },
    remove(id) {
      return serial(() => kv.del(id))
    },
  }
}

const MAX_ARCHIVED = 20
const TITLE_LENGTH = 80

/** Zakończona rozmowa w archiwum urządzenia (ADR-0081). */
export interface ArchivedConversation {
  id: string
  title: string
  updatedAt: number
  messages: UIMessage[]
}

const archiveKey = (chatId: string): string => `archive:${chatId}`

const readArchive = async (kv: KeyValue, chatId: string): Promise<ArchivedConversation[]> => {
  try {
    const raw = await kv.get(archiveKey(chatId))
    if (!Array.isArray(raw)) return []
    return raw.flatMap((v: unknown) => {
      if (!v || typeof v !== 'object') return []
      const e = v as Record<string, unknown>
      if (typeof e.id !== 'string' || typeof e.title !== 'string' || typeof e.updatedAt !== 'number')
        return []
      if (!Array.isArray(e.messages)) return []
      return [{ id: e.id, title: e.title, updatedAt: e.updatedAt, messages: e.messages.filter(isMessage) }]
    })
  } catch {
    return []
  }
}

const titleOf = (messages: UIMessage[]): string => {
  const first = messages.find((m) => m.role === 'user')
  const text = first?.parts.map((p) => (p.type === 'text' ? p.text : '')).join('') ?? ''
  return text.trim().replace(/\s+/g, ' ').slice(0, TITLE_LENGTH)
}

/** Archiwum zakończonych rozmów: najwyżej 20 na tryb, najnowsze pierwsze (ADR-0081). */
export function createAssistantArchive(kv: KeyValue = idbKeyValue()) {
  // Operacje w kolejce czytają magazyn wprost: czekanie na `cleanup` w kolejce mogłoby ją zablokować.
  const update = (chatId: string, fn: (list: ArchivedConversation[]) => ArchivedConversation[]) =>
    serial(async () => kv.set(archiveKey(chatId), fn(await readArchive(kv, chatId))))
  return {
    async list(chatId: string): Promise<ArchivedConversation[]> {
      let pending: Promise<void>
      do {
        pending = cleanup
        await pending
      } while (pending !== cleanup)
      return readArchive(kv, chatId)
    },
    add(chatId: string, messages: UIMessage[]): Promise<void> {
      if (!messages.some((m) => m.role !== 'system')) return Promise.resolve()
      const entry: ArchivedConversation = {
        id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        title: titleOf(messages),
        updatedAt: Date.now(),
        // Kopia bez proxy Vue: IndexedDB nie klonuje obiektów reaktywnych; bez wyników z urządzenia (ADR-0077 pkt 2).
        messages: JSON.parse(
          JSON.stringify(withoutDeviceResults(messages).slice(-MAX_MESSAGES)),
        ) as UIMessage[],
      }
      return update(chatId, (list) => [entry, ...list].slice(0, MAX_ARCHIVED))
    },
    async take(chatId: string, id: string): Promise<UIMessage[] | null> {
      let found: UIMessage[] | null = null
      await update(chatId, (list) => {
        found = list.find((e) => e.id === id)?.messages ?? null
        return list.filter((e) => e.id !== id)
      })
      return found
    },
    remove(chatId: string, id: string): Promise<void> {
      return update(chatId, (list) => list.filter((e) => e.id !== id))
    },
    clear(chatId: string): Promise<void> {
      return serial(() => kv.del(archiveKey(chatId)))
    },
  }
}

export type AssistantArchive = ReturnType<typeof createAssistantArchive>

/** Wylogowanie: klucz, zgoda, historia i dokumenty asystenta znikają z urządzenia (ADR-0064 pkt 2 i 5). */
export async function clearAssistantData(kv: KeyValue = idbKeyValue()): Promise<void> {
  clearAssistantSettings()
  cleanup = serial(() => kv.clear())
  await cleanup
  // Testy i przeglądarki bez IndexedDB: brak dokumentów to nie błąd wylogowania.
  await withAssistantStore(DOCUMENTS_STORE, 'readwrite', (s) => s.clear()).catch(() => undefined)
}
