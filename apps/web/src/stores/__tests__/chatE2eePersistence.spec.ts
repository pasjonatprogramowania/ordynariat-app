import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearAllChatCache } from '@/features/chat/cache'
import { useChatStore } from '../chat'

const mocks = vi.hoisted(() => ({
  persist: vi.fn(async () => true),
  persisted: vi.fn(async () => false),
}))

// Silnik E2E bez sieci i IndexedDB: test sprawdza prośbę o trwały magazyn, nie kryptografię.
vi.mock('@ordynariat/api-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ordynariat/api-client')>()
  class FakeE2ee {
    init = async () => 'ready' as const
    setup = async () => ({ recoveryCode: 'AAAAA-BBBBB-CCCCC-DDDDD' })
    recover = async () => {}
    resetIdentity = async () => ({ recoveryCode: 'NEW11-NEW22-NEW33-NEW44' })
    prepareRoom = async () => ({ state: 'ready' as const, version: 1 })
  }
  return {
    ...actual,
    ChatE2ee: FakeE2ee,
    createChatKeyTransport: () => ({}),
    createIndexedDbKeyStore: () => ({}),
  }
})

vi.mock('@/app/queue', () => ({ writeQueue: { enqueue: vi.fn(), flush: vi.fn() } }))
vi.mock('@/app/notifyLater', () => ({ notifyLater: vi.fn() }))
vi.mock('@/stores/session', () => ({
  sessionClient: { url: 'http://localhost', authToken: 'tok', fileUrl: () => '' },
  useSessionStore: () => ({ userId: 'u1', user: { id: 'u1', name: 'Jan' }, logout: vi.fn() }),
}))
vi.mock('@/stores/pilgrimage', () => ({
  usePilgrimageStore: () => ({ active: { id: 'pg1' }, activeId: 'pg1' }),
}))

/** Atrapa IndexedDB: zapisuje, które bazy otwarto i który magazyn wyczyszczono. */
const fakeIndexedDb = () => {
  const opened: string[] = []
  const cleared: string[] = []
  return {
    opened,
    cleared,
    factory: {
      open: (name: string) => {
        opened.push(name)
        const tx = {
          objectStore: () => ({
            clear: () => {
              cleared.push(name)
              queueMicrotask(() => tx.oncomplete?.())
            },
          }),
          oncomplete: null as (() => void) | null,
          onerror: null,
          onabort: null,
        }
        const db = {
          objectStoreNames: { contains: () => true },
          transaction: () => tx,
          close: () => {},
        }
        const req = {
          result: db,
          onsuccess: null as (() => void) | null,
          onupgradeneeded: null as (() => void) | null,
          onerror: null,
        }
        queueMicrotask(() => req.onsuccess?.())
        return req
      },
    },
  }
}

describe('trwałość kluczy E2E czatu', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.stubGlobal('navigator', {
      onLine: true,
      storage: { persist: mocks.persist, persisted: mocks.persisted },
    })
  })

  afterEach(() => vi.unstubAllGlobals())

  it('czyszczenie cache wiadomości nie dotyka bazy kluczy E2E', async () => {
    const idb = fakeIndexedDb()
    vi.stubGlobal('indexedDB', idb.factory)
    await clearAllChatCache()
    expect(idb.cleared).toEqual(['ordynariat-chat-cache'])
    expect(idb.opened).not.toContain('ordynariat-chat-keys')
  })

  it('store eksponuje stan trwałego magazynu i prosi o niego przy konfiguracji E2E', async () => {
    const store = useChatStore()
    expect(store.e2eeStoragePersisted).toBeNull()
    expect(await store.ensureE2eeRoom('r1')).toBe(true)
    await vi.waitFor(() => expect(mocks.persist).toHaveBeenCalledTimes(1))
    expect(mocks.persisted).toHaveBeenCalled()
    expect(store.e2eeStoragePersisted).toBe(true)
  })
})
