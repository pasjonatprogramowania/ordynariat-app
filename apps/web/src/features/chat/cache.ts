import { toCacheForm } from '@ordynariat/api-client'
import type { UiMessage } from '@/stores/chat'

const DB_NAME = 'ordynariat-chat-cache'
const STORE = 'chat-messages'
const MAX_PER_ROOM = 50
const TTL_MS = 7 * 24 * 60 * 60 * 1000

type RoomCache = { roomId: string; savedAt: number; messages: UiMessage[] }

const openDb = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('no-idb'))
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'roomId' })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error || new Error('idb-open'))
  })

const txDone = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error || new Error('tx'))
    tx.onabort = () => reject(tx.error || new Error('tx-abort'))
  })

export async function loadRoomCache(roomId: string): Promise<UiMessage[] | null> {
  try {
    const db = await openDb()
    const tx = db.transaction(STORE, 'readonly')
    const req = tx.objectStore(STORE).get(roomId) as IDBRequest<RoomCache | undefined>
    const rec = await new Promise<RoomCache | undefined>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    await txDone(tx)
    db.close()
    if (!rec || !Array.isArray(rec.messages)) return null
    if (Date.now() - (rec.savedAt || 0) > TTL_MS) {
      await clearRoomCache(roomId)
      return null
    }
    return rec.messages.slice(-MAX_PER_ROOM)
  } catch {
    return null
  }
}

export async function saveRoomCache(roomId: string, messages: UiMessage[]): Promise<void> {
  try {
    const toSave = messages
      .filter((m) => m && m.id && !String(m.id).startsWith('tmp_'))
      .map(toCacheForm) // ADR-0060: w cache tylko szyfrogram
      .slice(-MAX_PER_ROOM)
    const db = await openDb()
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put({ roomId, savedAt: Date.now(), messages: toSave } as RoomCache)
    await txDone(tx)
    db.close()
  } catch {
    // cache jest opcjonalny
  }
}

export async function clearRoomCache(roomId: string): Promise<void> {
  try {
    const db = await openDb()
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).delete(roomId)
    await txDone(tx)
    db.close()
  } catch {
    /* ignore */
  }
}

export async function clearAllChatCache(): Promise<void> {
  try {
    const db = await openDb()
    if (!db.objectStoreNames.contains(STORE)) {
      db.close()
      return
    }
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).clear()
    await txDone(tx)
    db.close()
  } catch {
    /* ignore */
  }
}
