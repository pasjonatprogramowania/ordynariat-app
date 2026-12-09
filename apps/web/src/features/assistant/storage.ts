import type { ChatStorage, UIMessage } from 'vue-llm'
import { DEVICE_TOOL_NAMES } from './localTools'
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

/** Wyniki narzędzi na urządzeniu nie trafiają do historii, zostaje tekst odpowiedzi (ADR-0072 pkt 2). */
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

/** Wylogowanie: klucz, zgoda, historia i dokumenty asystenta znikają z urządzenia (ADR-0064 pkt 2 i 5). */
export async function clearAssistantData(kv: KeyValue = idbKeyValue()): Promise<void> {
  clearAssistantSettings()
  cleanup = serial(() => kv.clear())
  await cleanup
  // Testy i przeglądarki bez IndexedDB: brak dokumentów to nie błąd wylogowania.
  await withAssistantStore(DOCUMENTS_STORE, 'readwrite', (s) => s.clear()).catch(() => undefined)
}
