/**
 * Lokalny magazyn kluczy czatu E2E (ADR-0060). Klucze to `CryptoKey` zapisane w IndexedDB
 * przez structured clone — klucz prywatny i klucze pokoi są non-extractable, więc nie da się
 * ich odczytać skryptem ani wyeksportować. Nigdy `localStorage`.
 */
export interface StoredIdentity {
  publicKey: string
  privateKey: CryptoKey
}

/**
 * Lokalna kopia kodu awaryjnego zaszyfrowana kluczem AES-GCM, który sam nigdy nie opuszcza
 * urządzenia (non-extractable). Jawny kod nie trafia do magazynu.
 */
export interface SealedRecoverySecret {
  wrapKey: CryptoKey
  iv: Uint8Array
  ct: ArrayBuffer
}

export interface KeyStore {
  getIdentity(userId: string): Promise<StoredIdentity | null>
  putIdentity(userId: string, identity: StoredIdentity): Promise<void>
  getRoomKey(userId: string, room: string, version: number): Promise<CryptoKey | null>
  putRoomKey(userId: string, room: string, version: number, key: CryptoKey): Promise<void>
  /** Najwyższa wersja klucza pokoju zapisana lokalnie (0 = brak) — działa offline. */
  getLatestRoomVersion(userId: string, room: string): Promise<number>
  getRecoverySecret?(userId: string): Promise<SealedRecoverySecret | null>
  putRecoverySecret?(userId: string, secret: SealedRecoverySecret): Promise<void>
  /** Usuwa całą tożsamość i klucze użytkownika (wylogowanie / reset). */
  clear(userId: string): Promise<void>
}

export const createMemoryKeyStore = (): KeyStore => {
  const identities = new Map<string, StoredIdentity>()
  const roomKeys = new Map<string, CryptoKey>()
  const recoverySecrets = new Map<string, SealedRecoverySecret>()
  const rk = (u: string, r: string, v: number): string => `${u}|${r}|${v}`
  return {
    getIdentity: async (u) => identities.get(u) ?? null,
    putIdentity: async (u, id) => void identities.set(u, id),
    getRoomKey: async (u, r, v) => roomKeys.get(rk(u, r, v)) ?? null,
    putRoomKey: async (u, r, v, k) => void roomKeys.set(rk(u, r, v), k),
    getLatestRoomVersion: async (u, r) => {
      let max = 0
      for (const key of roomKeys.keys()) {
        const [ku, kr, kv] = key.split('|')
        if (ku === u && kr === r) max = Math.max(max, Number(kv))
      }
      return max
    },
    getRecoverySecret: async (u) => recoverySecrets.get(u) ?? null,
    putRecoverySecret: async (u, secret) => void recoverySecrets.set(u, secret),
    clear: async (u) => {
      identities.delete(u)
      recoverySecrets.delete(u)
      for (const key of [...roomKeys.keys()]) if (key.startsWith(`${u}|`)) roomKeys.delete(key)
    },
  }
}

/** Górna granica zakresu kluczy o wspólnym prefiksie. */
const MAX_CHAR = String.fromCharCode(0xffff)
const DB_NAME = 'ordynariat-chat-keys'
const STORE = 'keys'

const openDb = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('no-idb'))
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('idb-open'))
  })

const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const req = fn(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(req.result)
      tx.onerror = () => reject(tx.error ?? new Error('tx'))
      tx.onabort = () => reject(tx.error ?? new Error('tx-abort'))
    })
  } finally {
    db.close()
  }
}

export const createIndexedDbKeyStore = (): KeyStore => ({
  getIdentity: async (u) =>
    ((await run('readonly', (s) => s.get(`id|${u}`))) as StoredIdentity | undefined) ?? null,
  putIdentity: async (u, id) => void (await run('readwrite', (s) => s.put(id, `id|${u}`))),
  getRoomKey: async (u, r, v) =>
    ((await run('readonly', (s) => s.get(`rk|${u}|${r}|${v}`))) as CryptoKey | undefined) ?? null,
  putRoomKey: async (u, r, v, k) => {
    await run('readwrite', (s) => s.put(k, `rk|${u}|${r}|${v}`))
    const latest = await createIndexedDbKeyStore().getLatestRoomVersion(u, r)
    if (v > latest) await run('readwrite', (s) => s.put(v, `lv|${u}|${r}`))
  },
  getLatestRoomVersion: async (u, r) =>
    ((await run('readonly', (s) => s.get(`lv|${u}|${r}`))) as number | undefined) ?? 0,
  getRecoverySecret: async (u) =>
    ((await run('readonly', (s) => s.get(`rs|${u}`))) as SealedRecoverySecret | undefined) ?? null,
  putRecoverySecret: async (u, secret) => void (await run('readwrite', (s) => s.put(secret, `rs|${u}`))),
  clear: async (u) => {
    await run('readwrite', (s) => s.delete(IDBKeyRange.bound(`id|${u}`, `id|${u}${MAX_CHAR}`)))
    await run('readwrite', (s) => s.delete(IDBKeyRange.bound(`rk|${u}|`, `rk|${u}|${MAX_CHAR}`)))
    await run('readwrite', (s) => s.delete(IDBKeyRange.bound(`lv|${u}|`, `lv|${u}|${MAX_CHAR}`)))
    await run('readwrite', (s) => s.delete(IDBKeyRange.bound(`rs|${u}`, `rs|${u}${MAX_CHAR}`)))
  },
})
