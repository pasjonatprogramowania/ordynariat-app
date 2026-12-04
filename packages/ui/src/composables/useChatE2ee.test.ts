import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatE2ee, type E2eeEngine } from './useChatE2ee.js'

const engine = (over: Partial<E2eeEngine> = {}): E2eeEngine => ({
  init: vi.fn(async () => 'ready' as const),
  setup: vi.fn(async () => ({ recoveryCode: 'AAAAA-BBBBB-CCCCC-DDDDD' })),
  recover: vi.fn(async () => {}),
  resetIdentity: vi.fn(async () => ({ recoveryCode: 'NEW11-NEW22-NEW33-NEW44' })),
  prepareRoom: vi.fn(async () => ({ state: 'ready' as const, version: 1 })),
  ...over,
})

describe('useChatE2ee', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('pierwsze użycie: automatyczna konfiguracja i jednorazowy kod odzyskiwania', async () => {
    const e = engine({ init: vi.fn(async () => 'needs_setup' as const) })
    const s = useChatE2ee(() => e)
    expect(await s.ensureRoom('r1')).toBe(true)
    expect(s.recoveryCode.value).toBe('AAAAA-BBBBB-CCCCC-DDDDD')
    s.ackRecoveryCode()
    expect(s.recoveryCode.value).toBeNull()
    expect(e.setup).toHaveBeenCalledTimes(1)
  })

  it('nowe urządzenie: identity=needs_recovery blokuje pokój do podania kodu', async () => {
    const e = engine({ init: vi.fn(async () => 'needs_recovery' as const) })
    const s = useChatE2ee(() => e)
    expect(await s.ensureRoom('r1')).toBe(false)
    expect(s.identity.value).toBe('needs_recovery')
    expect(await s.recover('KOD')).toBe(true)
    expect(await s.ensureRoom('r1')).toBe(true)
  })

  it('po odblokowaniu kodem pokój odświeża wiadomości (onRoomReady), bo były zablokowane', async () => {
    const e = engine({ init: vi.fn(async () => 'needs_recovery' as const) })
    const onRoomReady = vi.fn()
    const s = useChatE2ee(() => e, { onRoomReady })
    expect(await s.ensureRoom('r1')).toBe(false)
    expect(s.roomState.value.r1).toBe('waiting')
    expect(await s.recover('KOD')).toBe(true)
    expect(await s.ensureRoom('r1')).toBe(true)
    expect(onRoomReady).toHaveBeenCalledWith('r1')
  })

  it('zły kod odzyskiwania ustawia komunikat, nie rzuca', async () => {
    const e = engine({
      init: vi.fn(async () => 'needs_recovery' as const),
      recover: vi.fn(async () => {
        throw Object.assign(new Error('bad'), { code: 'bad_passphrase' })
      }),
    })
    const s = useChatE2ee(() => e)
    await s.ensureRoom('r1')
    expect(await s.recover('ZLY')).toBe(false)
    expect(s.error.value).toContain('Niepoprawny kod')
    expect(s.identity.value).toBe('needs_recovery')
  })

  it('awaria inna niż zły kod (sieć, brak kopii) nie udaje złego kodu', async () => {
    const e = engine({
      init: vi.fn(async () => 'needs_recovery' as const),
      recover: vi.fn(async () => {
        throw Object.assign(new Error('Brak kopii klucza na serwerze.'), { code: 'unsupported' })
      }),
    })
    const s = useChatE2ee(() => e)
    await s.ensureRoom('r1')
    expect(await s.recover('DOBRY')).toBe(false)
    expect(s.error.value).not.toContain('Niepoprawny kod')
    expect(s.error.value).toContain('Nie udało się odblokować czatu')
    expect(s.error.value).toContain('unsupported')
  })

  it('pokój w stanie waiting jest ponawiany i wywołuje onRoomReady po odblokowaniu', async () => {
    const states = ['waiting', 'ready'] as const
    let i = 0
    const onRoomReady = vi.fn()
    const e = engine({ prepareRoom: vi.fn(async () => ({ state: states[Math.min(i++, 1)]!, version: 1 })) })
    const s = useChatE2ee(() => e, { onRoomReady })
    expect(await s.ensureRoom('r1')).toBe(false)
    expect(s.roomState.value.r1).toBe('waiting')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(s.roomState.value.r1).toBe('ready')
    expect(onRoomReady).toHaveBeenCalledWith('r1')
  })

  it('reset tożsamości pokazuje nowy kod i czyści stany pokoi', async () => {
    const s = useChatE2ee(() => engine())
    await s.ensureRoom('r1')
    expect(await s.resetIdentity()).toBe(true)
    expect(s.recoveryCode.value).toBe('NEW11-NEW22-NEW33-NEW44')
    expect(s.roomState.value).toEqual({})
  })
})
