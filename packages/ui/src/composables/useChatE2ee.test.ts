import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatMessage } from '@ordynariat/shared'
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

  it('zapieczętowana kopia (autoRecoverySealed): bez modalu kodu, tylko zamykalna informacja', async () => {
    const e = engine({
      init: vi.fn(async () => 'needs_setup' as const),
      setup: vi.fn(async () => ({ recoveryCode: 'AAAAA-BBBBB-CCCCC-DDDDD', autoRecoverySealed: true })),
    })
    const s = useChatE2ee(() => e)
    expect(await s.ensureRoom('r1')).toBe(true)
    expect(s.recoveryCode.value).toBeNull()
    expect(s.autoProtectedNotice.value).toBe(true)
    s.dismissAutoProtectedNotice()
    expect(s.autoProtectedNotice.value).toBe(false)
  })

  it('starszy silnik (bez autoRecoverySealed) dalej pokazuje kod odzyskiwania', async () => {
    const e = engine({
      init: vi.fn(async () => 'needs_setup' as const),
      setup: vi.fn(async () => ({ recoveryCode: 'OLD11-OLD22-OLD33-OLD44', autoRecoverySealed: undefined })),
    })
    const s = useChatE2ee(() => e)
    expect(await s.ensureRoom('r1')).toBe(true)
    expect(s.recoveryCode.value).toBe('OLD11-OLD22-OLD33-OLD44')
    expect(s.autoProtectedNotice.value).toBe(false)
  })

  it('reset przy zapieczętowanej kopii też nie wymusza modalu kodu', async () => {
    const s = useChatE2ee(() =>
      engine({
        resetIdentity: vi.fn(async () => ({
          recoveryCode: 'NEW11-NEW22-NEW33-NEW44',
          autoRecoverySealed: true,
        })),
      }),
    )
    expect(await s.resetIdentity()).toBe(true)
    expect(s.recoveryCode.value).toBeNull()
    expect(s.autoProtectedNotice.value).toBe(true)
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

  it('klucz zmieniony na innym urządzeniu (invalid_key) podpowiada ponowić i „Nie mam kodu”', async () => {
    const e = engine({
      init: vi.fn(async () => 'needs_recovery' as const),
      recover: vi.fn(async () => {
        throw Object.assign(new Error('invalid_key'), { code: 'invalid_key' })
      }),
    })
    const s = useChatE2ee(() => e)
    await s.ensureRoom('r1')
    expect(await s.recover('KOD')).toBe(false)
    expect(s.error.value).toBe(
      'Klucz czatu zmienił się na innym urządzeniu. Spróbuj ponownie, a jeśli to nie pomoże, wybierz „Nie mam kodu”.',
    )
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

  it('#832: odczytana wiadomość w czekającym pokoju odświeża stan bez czekania na ponowienie', async () => {
    const prepareRoom = vi
      .fn<E2eeEngine['prepareRoom']>()
      .mockResolvedValueOnce({ state: 'waiting', version: 1 })
      .mockResolvedValue({ state: 'ready', version: 1 })
    const s = useChatE2ee(() => engine({ prepareRoom }))
    await s.ensureRoom('r1')

    s.noteDecrypted('r1', [{ ciphertext: 'c', body: '' }, { body: 'jawna' }])
    expect(prepareRoom).toHaveBeenCalledTimes(1)

    s.noteDecrypted('r1', [{ ciphertext: 'c', body: 'odczytana' }])
    await vi.advanceTimersByTimeAsync(0)
    expect(s.roomState.value.r1).toBe('ready')

    s.noteDecrypted('r1', [{ ciphertext: 'c', body: 'odczytana' }])
    await vi.advanceTimersByTimeAsync(60_000)
    expect(prepareRoom).toHaveBeenCalledTimes(2)
  })

  it('#832: czytelny plik ze starszym kluczem to jedno sprawdzenie, a pokój dalej czeka', async () => {
    const prepareRoom = vi.fn<E2eeEngine['prepareRoom']>().mockResolvedValue({ state: 'waiting', version: 2 })
    const onRoomReady = vi.fn()
    const s = useChatE2ee(() => engine({ prepareRoom }), { onRoomReady })
    await s.ensureRoom('r1')

    const encryptedFiles = [{ id: 'f0' }] as unknown as ChatMessage['encryptedFiles']
    s.noteDecrypted('r1', [{ ciphertext: 'c', body: '', encryptedFiles }])
    await vi.advanceTimersByTimeAsync(0)
    expect(prepareRoom).toHaveBeenCalledTimes(2)
    expect(s.roomState.value.r1).toBe('waiting')
    expect(onRoomReady).not.toHaveBeenCalled()
  })

  it('reset tożsamości pokazuje nowy kod i czyści stany pokoi', async () => {
    const s = useChatE2ee(() => engine())
    await s.ensureRoom('r1')
    expect(await s.resetIdentity()).toBe(true)
    expect(s.recoveryCode.value).toBe('NEW11-NEW22-NEW33-NEW44')
    expect(s.roomState.value).toEqual({})
  })

  it('konfiguracja poza widokiem z dialogiem nie gubi kodu: reset go zachowuje, czyści dopiero ack', async () => {
    const e = engine({ init: vi.fn(async () => 'needs_setup' as const) })
    const s = useChatE2ee(() => e)
    // np. wysyłka z innego widoku albo przeładowanie kontekstu pielgrzymki przed wejściem do pokoju
    await s.ensureRoom('r1')
    expect(s.recoveryCode.value).toBe('AAAAA-BBBBB-CCCCC-DDDDD')
    s.reset()
    expect(s.recoveryCode.value).toBe('AAAAA-BBBBB-CCCCC-DDDDD')
    s.ackRecoveryCode()
    expect(s.recoveryCode.value).toBeNull()
  })

  describe('reset w trakcie pracy silnika (#808)', () => {
    /** Obietnica rozstrzygana z testu. */
    const gate = <T>() => {
      let open!: (value: T) => void
      const promise = new Promise<T>((resolve) => (open = resolve))
      return { promise, open }
    }

    it('spóźniony start starego silnika nie zastępuje startu nowego', async () => {
      const slow = gate<'ready'>()
      const old = engine({ init: vi.fn(() => slow.promise) })
      const fresh = engine()
      let current = old
      const s = useChatE2ee(() => current)
      const first = s.ensureRoom('r1')
      current = fresh
      s.reset()
      expect(await s.ensureRoom('r2')).toBe(true)
      slow.open('ready')
      expect(await first).toBe(false)
      expect(fresh.init).toHaveBeenCalledTimes(1)
      expect(old.prepareRoom).not.toHaveBeenCalled()
      expect(s.roomState.value).toEqual({ r2: 'ready' })
    })

    it('ta sama osoba po resecie czeka na trwające zakładanie kluczy zamiast zakładać drugie', async () => {
      let finish!: (v: { recoveryCode: string }) => void
      const first = engine({
        init: vi.fn(async () => 'needs_setup' as const),
        setup: vi.fn(() => new Promise<{ recoveryCode: string }>((r) => (finish = r))),
      })
      const second = engine()
      let current = first
      const s = useChatE2ee(() => current, { getOwner: () => 'anna' })
      const before = s.ensureRoom('r1')
      await vi.advanceTimersByTimeAsync(0)
      expect(first.setup).toHaveBeenCalledTimes(1)

      s.reset()
      current = second
      const after = s.ensureRoom('r1')
      await vi.advanceTimersByTimeAsync(0)
      expect(second.init).not.toHaveBeenCalled()

      finish({ recoveryCode: 'KOD-PIERWSZY' })
      expect(await before).toBe(false)
      expect(await after).toBe(true)
      expect(second.setup).not.toHaveBeenCalled()
      expect(s.recoveryCode.value).toBe('KOD-PIERWSZY')
    })

    it('nieudane zakładanie kluczy sprzed resetu nie blokuje nowego', async () => {
      let fail!: (e: Error) => void
      const first = engine({
        init: vi.fn(async () => 'needs_setup' as const),
        setup: vi.fn(() => new Promise<{ recoveryCode: string }>((_, reject) => (fail = reject))),
      })
      const second = engine({
        init: vi.fn(async () => 'needs_setup' as const),
        setup: vi.fn(async () => ({ recoveryCode: 'KOD-DRUGI' })),
      })
      let current = first
      const s = useChatE2ee(() => current, { getOwner: () => 'anna' })
      const before = s.ensureRoom('r1')
      await vi.advanceTimersByTimeAsync(0)
      s.reset()
      current = second
      const after = s.ensureRoom('r1')
      fail(new Error('sieć'))
      expect(await before).toBe(false)
      expect(await after).toBe(true)
      expect(s.recoveryCode.value).toBe('KOD-DRUGI')
    })

    it('zmiana osoby w trakcie sprawdzania tożsamości: kod nie trafia do następnej', async () => {
      const slow = gate<'needs_setup'>()
      const e = engine({ init: vi.fn(() => slow.promise) })
      let person = 'anna'
      const s = useChatE2ee(() => e, { getOwner: () => person })
      const first = s.ensureRoom('r1')
      await vi.waitFor(() => expect(e.init).toHaveBeenCalled())
      // Wylogowanie bez `reset`: watcher sesji jeszcze nie zadziałał.
      person = 'jan'
      slow.open('needs_setup')
      await first
      expect(s.recoveryCode.value).toBeNull()
    })

    it('następna osoba nie czeka na zakładanie kluczy poprzedniej', async () => {
      const first = engine({
        init: vi.fn(async () => 'needs_setup' as const),
        setup: vi.fn(() => new Promise<{ recoveryCode: string }>(() => {})),
      })
      let current = first
      let person = 'anna'
      const s = useChatE2ee(() => current, { getOwner: () => person })
      void s.ensureRoom('r1')
      await vi.advanceTimersByTimeAsync(0)
      person = 'jan'
      current = engine()
      s.reset()
      expect(await s.ensureRoom('r1')).toBe(true)
    })

    it('reset zwalnia blokadę przycisków, a spóźniony koniec pracy nie zdejmuje nowej', async () => {
      const ends: Array<() => void> = []
      const s = useChatE2ee(() => engine({ recover: vi.fn(() => new Promise<void>((r) => ends.push(r))) }))
      const old = s.recover('KOD')
      expect(s.busy.value).toBe(true)
      s.reset()
      expect(s.busy.value).toBe(false)
      const next = s.recover('KOD')
      ends[0]!()
      await old
      expect(s.busy.value).toBe(true)
      ends[1]!()
      await next
      expect(s.busy.value).toBe(false)
    })

    it('stary silnik po resecie nie zakłada kluczy', async () => {
      const slow = gate<'needs_setup'>()
      const old = engine({ init: vi.fn(() => slow.promise) })
      const s = useChatE2ee(() => old)
      const first = s.ensureRoom('r1')
      s.reset()
      slow.open('needs_setup')
      await first
      expect(old.setup).not.toHaveBeenCalled()
      expect(s.identity.value).toBe('unknown')
    })

    it.each([
      ['ta sama osoba dostaje kod', 'a', 'KOD-A'],
      ['inna osoba nie widzi cudzego kodu', 'b', null],
    ])('klucze założone tuż przed resetem: %s', async (_name, nextOwner, expected) => {
      const slow = gate<{ recoveryCode: string }>()
      const old = engine({
        init: vi.fn(async () => 'needs_setup' as const),
        setup: vi.fn(() => slow.promise),
      })
      let owner = 'a'
      const s = useChatE2ee(() => old, { getOwner: () => owner })
      const first = s.ensureRoom('r1')
      await vi.waitFor(() => expect(old.setup).toHaveBeenCalled())
      owner = nextOwner
      s.reset()
      slow.open({ recoveryCode: 'KOD-A' })
      await first
      expect(s.recoveryCode.value).toBe(expected)
      expect(s.identity.value).toBe('unknown')
    })

    it('zmiana osoby czyści kod i komunikat o kopii, zmiana pielgrzymki je zostawia', async () => {
      let owner = 'a'
      const s = useChatE2ee(() => engine({ init: vi.fn(async () => 'needs_setup' as const) }), {
        getOwner: () => owner,
      })
      await s.ensureRoom('r1')
      s.autoProtectedNotice.value = true
      s.reset()
      expect(s.recoveryCode.value).toBe('AAAAA-BBBBB-CCCCC-DDDDD')
      expect(s.autoProtectedNotice.value).toBe(true)
      owner = 'b'
      s.reset()
      expect(s.recoveryCode.value).toBeNull()
      expect(s.autoProtectedNotice.value).toBe(false)
    })

    it('spóźnione odblokowanie kodem nie oznacza nowego silnika jako gotowego', async () => {
      const slow = gate<void>()
      const old = engine({ recover: vi.fn(() => slow.promise) })
      const s = useChatE2ee(() => old)
      const done = s.recover('KOD')
      s.reset()
      slow.open()
      await done
      expect(s.identity.value).toBe('unknown')
    })

    it('spóźnione przygotowanie pokoju nie wraca do wyczyszczonego stanu', async () => {
      const slow = gate<{ state: 'ready'; version: number }>()
      const old = engine({ prepareRoom: vi.fn(() => slow.promise) })
      const s = useChatE2ee(() => old)
      const first = s.ensureRoom('r1')
      await vi.waitFor(() => expect(old.prepareRoom).toHaveBeenCalled())
      s.reset()
      slow.open({ state: 'ready', version: 1 })
      expect(await first).toBe(false)
      expect(s.roomState.value).toEqual({})
    })
  })

  it('kod odzyskiwania nie trafia do localStorage ani sessionStorage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const e = engine({ init: vi.fn(async () => 'needs_setup' as const) })
    const s = useChatE2ee(() => e)
    await s.ensureRoom('r1')
    const code = s.recoveryCode.value!
    const writes = setItem.mock.calls.map((c) => c.join('='))
    expect(writes.some((w) => w.includes(code))).toBe(false)
    setItem.mockRestore()
  })

  it('przywrócenie czatu otwiera się na żądanie użytkownika, nie przy każdym wejściu do pokoju', async () => {
    const e = engine({ init: vi.fn(async () => 'needs_recovery' as const) })
    const s = useChatE2ee(() => e)
    await s.ensureRoom('r1')
    expect(s.recoveryRequest.value).toBeNull()
    s.requestRecovery()
    expect(s.recoveryRequest.value).toBe('recover')
    expect(await s.recover('KOD')).toBe(true)
    expect(s.recoveryRequest.value).toBeNull()
  })

  it('zamknięcie prośby o kod („Później") nie wraca przy kolejnym wejściu do pokoju', async () => {
    const e = engine({ init: vi.fn(async () => 'needs_recovery' as const) })
    const s = useChatE2ee(() => e)
    await s.ensureRoom('r1')
    s.requestRecovery()
    s.closeRecoveryDialog()
    expect(s.recoveryRequest.value).toBeNull()
    await s.ensureRoom('r1')
    expect(s.recoveryRequest.value).toBeNull()
  })

  it('żądanie „Zacznij od nowa" otwiera potwierdzenie resetu', async () => {
    const e = engine({ init: vi.fn(async () => 'needs_recovery' as const) })
    const s = useChatE2ee(() => e)
    await s.ensureRoom('r1')
    s.requestReset()
    expect(s.recoveryRequest.value).toBe('reset')
    expect(await s.resetIdentity()).toBe(true)
    expect(s.recoveryRequest.value).toBeNull()
    expect(s.recoveryCode.value).toBe('NEW11-NEW22-NEW33-NEW44')
  })

  it('po utworzeniu tożsamości prosi o trwały magazyn kluczy', async () => {
    const e = engine({ init: vi.fn(async () => 'needs_setup' as const) })
    const requestStoragePersistence = vi.fn(async () => true)
    const s = useChatE2ee(() => e, { requestStoragePersistence })
    expect(s.storagePersisted.value).toBeNull()
    expect(await s.ensureRoom('r1')).toBe(true)
    await vi.waitFor(() => expect(s.storagePersisted.value).toBe(true))
    expect(requestStoragePersistence).toHaveBeenCalledTimes(1)
  })

  it('po przywróceniu tożsamości kodem prosi o trwały magazyn kluczy', async () => {
    const e = engine({ init: vi.fn(async () => 'needs_recovery' as const) })
    const requestStoragePersistence = vi.fn(async () => true)
    const s = useChatE2ee(() => e, { requestStoragePersistence })
    await s.ensureRoom('r1')
    expect(requestStoragePersistence).not.toHaveBeenCalled()
    expect(await s.recover('KOD')).toBe(true)
    await vi.waitFor(() => expect(s.storagePersisted.value).toBe(true))
  })

  it('po resecie tożsamości prosi o trwały magazyn nowych kluczy', async () => {
    const requestStoragePersistence = vi.fn(async () => true)
    const s = useChatE2ee(() => engine(), { requestStoragePersistence })
    expect(await s.resetIdentity()).toBe(true)
    await vi.waitFor(() => expect(requestStoragePersistence).toHaveBeenCalledTimes(1))
    expect(s.storagePersisted.value).toBe(true)
  })

  it('gotowa tożsamość z init sprawdza trwały magazyn raz, nie po każdym resecie', async () => {
    const requestStoragePersistence = vi.fn(async () => true)
    const s = useChatE2ee(() => engine(), { requestStoragePersistence })
    await s.ensureRoom('r1')
    await vi.waitFor(() => expect(requestStoragePersistence).toHaveBeenCalledTimes(1))
    s.reset()
    await s.ensureRoom('r1')
    await Promise.resolve()
    expect(requestStoragePersistence).toHaveBeenCalledTimes(1)
  })

  it('brak zgody na trwały magazyn zapisuje false, ale nie blokuje pokoju', async () => {
    const requestStoragePersistence = vi.fn(async () => false)
    const s = useChatE2ee(() => engine(), { requestStoragePersistence })
    expect(await s.ensureRoom('r1')).toBe(true)
    await vi.waitFor(() => expect(s.storagePersisted.value).toBe(false))
  })

  it('błąd prośby o trwały magazyn nie psuje pokoju ani odblokowania', async () => {
    const requestStoragePersistence = vi.fn(async () => {
      throw new Error('brak zgody')
    })
    const s = useChatE2ee(() => engine(), { requestStoragePersistence })
    expect(await s.ensureRoom('r1')).toBe(true)
    expect(await s.recover('KOD')).toBe(true)
    await vi.waitFor(() => expect(s.storagePersisted.value).toBe(false))
  })

  it('bez funkcji trwałego magazynu stan pozostaje niesprawdzony', async () => {
    const s = useChatE2ee(() => engine())
    await s.ensureRoom('r1')
    expect(s.storagePersisted.value).toBeNull()
  })

  it('po gotowej tożsamości odświeża stan kopii w tle', async () => {
    const status = { hasBackup: true, autoRecoveryEnabled: true, hasPasskey: false }
    const getBackupStatus = vi.fn(async () => status)
    const s = useChatE2ee(() => engine({ getBackupStatus }))
    await s.ensureRoom('r1')
    await vi.waitFor(() => expect(s.backupStatus.value).toEqual(status))
  })

  it('po przywróceniu kodem odświeża stan kopii', async () => {
    const getBackupStatus = vi.fn(async () => ({
      hasBackup: true,
      autoRecoveryEnabled: false,
      hasPasskey: true,
    }))
    const e = engine({ init: vi.fn(async () => 'needs_recovery' as const), getBackupStatus })
    const s = useChatE2ee(() => e)
    await s.ensureRoom('r1')
    getBackupStatus.mockClear()
    expect(await s.recover('KOD')).toBe(true)
    await vi.waitFor(() => expect(getBackupStatus).toHaveBeenCalled())
  })

  it('refreshBackupStatus zwraca stan silnika, a błąd nie rzuca i zostawia poprzedni stan', async () => {
    const status = { hasBackup: true, autoRecoveryEnabled: true, hasPasskey: false }
    const e = engine({ getBackupStatus: vi.fn(async () => status) })
    const s = useChatE2ee(() => e)
    expect(s.backupStatus.value).toEqual({
      hasBackup: false,
      autoRecoveryEnabled: false,
      hasPasskey: false,
    })
    await expect(s.refreshBackupStatus()).resolves.toEqual(status)
    expect(s.backupStatus.value).toEqual(status)

    e.getBackupStatus = vi.fn(async () => {
      throw new Error('offline')
    })
    await expect(s.refreshBackupStatus()).resolves.toEqual(status)
    expect(s.backupStatus.value).toEqual(status)
  })

  it('disableAutoRecovery woła silnik i gasi flagę automatycznego odzysku', async () => {
    const disableAutoRecovery = vi.fn(async () => {})
    const e = engine({
      getBackupStatus: vi.fn(async () => ({
        hasBackup: true,
        autoRecoveryEnabled: true,
        hasPasskey: false,
      })),
      disableAutoRecovery,
    })
    const s = useChatE2ee(() => e)
    await s.refreshBackupStatus()
    expect(await s.disableAutoRecovery()).toBe(true)
    expect(disableAutoRecovery).toHaveBeenCalledTimes(1)
    expect(s.backupStatus.value.autoRecoveryEnabled).toBe(false)
    expect(s.busy.value).toBe(false)
  })

  it('błąd wyłączenia automatycznego odzysku zwraca false i komunikat', async () => {
    const e = engine({
      disableAutoRecovery: vi.fn(async () => {
        throw new Error('503')
      }),
    })
    const s = useChatE2ee(() => e)
    expect(await s.disableAutoRecovery()).toBe(false)
    expect(s.error.value).toContain('Nie udało się wyłączyć')
  })

  it('loadEmergencyCode zwraca kod z silnika, a brak metody lub błąd daje null', async () => {
    const s = useChatE2ee(() => engine({ exportEmergencyCode: vi.fn(async () => 'AAAAA-BBBBB-CCCCC-DDDDD') }))
    expect(await s.loadEmergencyCode()).toBe('AAAAA-BBBBB-CCCCC-DDDDD')

    expect(await useChatE2ee(() => engine()).loadEmergencyCode()).toBeNull()

    const broken = useChatE2ee(() =>
      engine({
        exportEmergencyCode: vi.fn(async () => {
          throw new Error('idb')
        }),
      }),
    )
    expect(await broken.loadEmergencyCode()).toBeNull()
  })

  it('reset czyści stan kopii', async () => {
    const e = engine({
      getBackupStatus: vi.fn(async () => ({
        hasBackup: true,
        autoRecoveryEnabled: true,
        hasPasskey: true,
      })),
    })
    const s = useChatE2ee(() => e)
    await s.refreshBackupStatus()
    expect(s.backupStatus.value.hasBackup).toBe(true)
    s.reset()
    expect(s.backupStatus.value).toEqual({
      hasBackup: false,
      autoRecoveryEnabled: false,
      hasPasskey: false,
    })
  })
})
