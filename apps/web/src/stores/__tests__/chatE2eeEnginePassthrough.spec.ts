import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '../chat'

/** Silnik widziany przez store: każda metoda, także spoza `E2eeEngine` (np. parowanie QR z master). */
interface TestEngine {
  init(): Promise<'ready'>
  setup(): Promise<{ recoveryCode: string }>
  recover(code: string): Promise<void>
  resetIdentity(): Promise<{ recoveryCode: string }>
  prepareRoom(room: string): Promise<{ state: 'ready'; version: number }>
  pairWithQr(code: string): Promise<string>
}

const mocks = vi.hoisted(() => {
  const calls: string[] = []
  class FakeE2ee {
    private record(method: string): void {
      // Wrapper musi wołać metodę z `this` silnika, nie z obiektem-opakowaniem.
      if (!(this instanceof FakeE2ee)) throw new Error('utracone `this` silnika')
      calls.push(method)
    }
    async init(): Promise<'ready'> {
      this.record('init')
      return 'ready'
    }
    async setup(): Promise<{ recoveryCode: string }> {
      this.record('setup')
      return { recoveryCode: 'AAAAA-BBBBB-CCCCC-DDDDD' }
    }
    async recover(code: string): Promise<void> {
      this.record(`recover:${code}`)
    }
    async resetIdentity(): Promise<{ recoveryCode: string }> {
      this.record('resetIdentity')
      return { recoveryCode: 'NEW11-NEW22-NEW33-NEW44' }
    }
    async prepareRoom(room: string): Promise<{ state: 'ready'; version: number }> {
      this.record(`prepareRoom:${room}`)
      return { state: 'ready', version: 1 }
    }
    async pairWithQr(code: string): Promise<string> {
      this.record(`pairWithQr:${code}`)
      return 'paired'
    }
  }
  return {
    calls,
    FakeE2ee,
    getEngine: null as (() => TestEngine | null) | null,
    options: null as {
      onRoomReady?: (room: string) => void
      requestStoragePersistence?: () => Promise<boolean>
    } | null,
  }
})

vi.mock('@ordynariat/ui/composables/useChatE2ee', () => ({
  useChatE2ee: (
    getEngine: () => TestEngine | null,
    options: {
      onRoomReady?: (room: string) => void
      requestStoragePersistence?: () => Promise<boolean>
    } = {},
  ) => {
    mocks.getEngine = getEngine
    mocks.options = options
    return {
      identity: 'unknown',
      storagePersisted: null,
      recoveryCode: null,
      recoveryRequest: null,
      roomState: {},
      busy: false,
      error: '',
      ensureRoom: vi.fn(async () => true),
      recover: vi.fn(async () => true),
      resetIdentity: vi.fn(async () => true),
      requestRecovery: vi.fn(),
      requestReset: vi.fn(),
      closeRecoveryDialog: vi.fn(),
      ackRecoveryCode: vi.fn(),
      reset: vi.fn(),
    }
  },
}))

vi.mock('@ordynariat/api-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ordynariat/api-client')>()
  return {
    ...actual,
    ChatE2ee: mocks.FakeE2ee,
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

describe('wrapper silnika E2E w store czatu', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mocks.calls.length = 0
    mocks.getEngine = null
    mocks.options = null
  })

  it('przekazuje każdą metodę silnika, także spoza interfejsu E2eeEngine, z zachowanym `this`', async () => {
    useChatStore()
    const getEngine = mocks.getEngine
    expect(getEngine).toBeTypeOf('function')
    const engine = getEngine?.()
    if (!engine) throw new Error('wrapper nie zwrócił silnika')

    await engine.init()
    await engine.setup()
    await engine.recover('KOD-1')
    await engine.resetIdentity()
    await engine.prepareRoom('r1')
    await engine.pairWithQr('QR-1')

    expect(mocks.calls).toEqual([
      'init',
      'setup',
      'recover:KOD-1',
      'resetIdentity',
      'prepareRoom:r1',
      'pairWithQr:QR-1',
    ])
  })

  it('przekazuje prośbę o trwały magazyn kluczy', async () => {
    const persist = vi.fn(async () => true)
    vi.stubGlobal('navigator', {
      storage: { persisted: vi.fn(async () => false), persist },
    })
    try {
      useChatStore()
      const request = mocks.options?.requestStoragePersistence
      expect(request).toBeTypeOf('function')
      expect(await request?.()).toBe(true)
      expect(persist).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
