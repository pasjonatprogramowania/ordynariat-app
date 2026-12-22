import { describe, expect, it, vi } from 'vitest'
import { COLLECTIONS, restoreIdentity } from '@ordynariat/shared'
import { PocketBaseClient } from '../client'
import { ApiError } from '../http'
import { createChatKeyTransport } from './chatKeyTransport'

const makeClient = (): PocketBaseClient =>
  new PocketBaseClient('http://127.0.0.1:8090', { token: 'jwt-user' })

describe('createChatKeyTransport (ADR-0060)', () => {
  it('getRoomStatus koduje room w ścieżce', async () => {
    const client = makeClient()
    const status = { currentVersion: 2, rotationNeeded: false, members: [] }
    const getSpy = vi.spyOn(client, 'get').mockResolvedValueOnce(status)
    const transport = createChatKeyTransport(client, 'user-1')

    const res = await transport.getRoomStatus('pokój & 1')
    expect(res).toEqual(status)
    expect(getSpy).toHaveBeenCalledWith(
      `/api/ordynariat/chat/rooms/${encodeURIComponent('pokój & 1')}/keys/status`,
    )
  })

  it('getOwnRoomKey filtruje po user, room i key_version i zwraca wrapped_key', async () => {
    const client = makeClient()
    const listSpy = vi.spyOn(client, 'list').mockResolvedValueOnce({
      items: [{ wrapped_key: 'wrapped-1' }],
      page: 1,
      perPage: 1,
      totalItems: 1,
      totalPages: 1,
    })
    const transport = createChatKeyTransport(client, 'user-1')

    const value = await transport.getOwnRoomKey('room-1', 3)
    expect(value).toBe('wrapped-1')
    expect(listSpy).toHaveBeenCalledWith(COLLECTIONS.chatRoomKeys, {
      query: {
        filter: 'user = "user-1" && room = "room-1" && key_version = 3',
        perPage: '1',
      },
    })
  })

  it('getOwnRoomKey zwraca null, gdy brak wpisów', async () => {
    const client = makeClient()
    vi.spyOn(client, 'list').mockResolvedValueOnce({
      items: [],
      page: 1,
      perPage: 1,
      totalItems: 0,
      totalPages: 0,
    })
    const transport = createChatKeyTransport(client, 'user-1')

    expect(await transport.getOwnRoomKey('room-1', 1)).toBeNull()
  })

  it('escapuje cudzysłowy i backslashe w filtrze', async () => {
    const client = makeClient()
    const listSpy = vi.spyOn(client, 'list').mockResolvedValueOnce({
      items: [],
      page: 1,
      perPage: 1,
      totalItems: 0,
      totalPages: 0,
    })
    const transport = createChatKeyTransport(client, 'u"ser\\1')

    await transport.getOwnRoomKey('ro"om\\1', 2)
    expect(listSpy).toHaveBeenCalledWith(COLLECTIONS.chatRoomKeys, {
      query: {
        filter: 'user = "u\\"ser\\\\1" && room = "ro\\"om\\\\1" && key_version = 2',
        perPage: '1',
      },
    })
  })

  it('createRoomKey zwraca true i wysyła pełny rekord', async () => {
    const client = makeClient()
    const createSpy = vi.spyOn(client, 'create').mockResolvedValueOnce({ id: 'rk-1' })
    const transport = createChatKeyTransport(client, 'user-1')

    const res = await transport.createRoomKey({
      room: 'room-1',
      user: 'user-1',
      keyVersion: 4,
      wrappedKey: 'wk',
      epochRoot: true,
    })
    expect(res).toBe(true)
    expect(createSpy).toHaveBeenCalledWith(COLLECTIONS.chatRoomKeys, {
      room: 'room-1',
      user: 'user-1',
      key_version: 4,
      wrapped_key: 'wk',
      epoch_root: true,
    })
  })

  it('createRoomKey zwraca false dla ApiError 400 i 403', async () => {
    const client = makeClient()
    const createSpy = vi.spyOn(client, 'create')
    const transport = createChatKeyTransport(client, 'user-1')
    const input = { room: 'room-1', user: 'user-1', keyVersion: 1, wrappedKey: 'wk', epochRoot: false }

    createSpy.mockRejectedValueOnce(new ApiError('Konflikt', 400, 'validation'))
    expect(await transport.createRoomKey(input)).toBe(false)

    createSpy.mockRejectedValueOnce(new ApiError('Brak dostępu', 403, 'forbidden'))
    expect(await transport.createRoomKey(input)).toBe(false)
  })

  it('createRoomKey rzuca dla ApiError 500 i błędu sieci', async () => {
    const client = makeClient()
    const createSpy = vi.spyOn(client, 'create')
    const transport = createChatKeyTransport(client, 'user-1')
    const input = { room: 'room-1', user: 'user-1', keyVersion: 1, wrappedKey: 'wk', epochRoot: false }

    createSpy.mockRejectedValueOnce(new ApiError('Błąd serwera', 500))
    await expect(transport.createRoomKey(input)).rejects.toBeInstanceOf(ApiError)

    createSpy.mockRejectedValueOnce(new Error('network'))
    await expect(transport.createRoomKey(input)).rejects.toThrow('network')
  })

  it('deleteOwnRoomKeys usuwa każdy wpis z listy', async () => {
    const client = makeClient()
    const listSpy = vi.spyOn(client, 'list').mockResolvedValueOnce({
      items: [{ id: 'rk-1' }, { id: 'rk-2' }],
      page: 1,
      perPage: 200,
      totalItems: 2,
      totalPages: 1,
    })
    const removeSpy = vi.spyOn(client, 'remove').mockResolvedValue(undefined)
    const transport = createChatKeyTransport(client, 'user-1')

    await transport.deleteOwnRoomKeys()
    expect(listSpy).toHaveBeenCalledWith(COLLECTIONS.chatRoomKeys, {
      query: { filter: 'user = "user-1"', perPage: '200' },
    })
    expect(removeSpy).toHaveBeenCalledTimes(2)
    expect(removeSpy).toHaveBeenNthCalledWith(1, COLLECTIONS.chatRoomKeys, 'rk-1')
    expect(removeSpy).toHaveBeenNthCalledWith(2, COLLECTIONS.chatRoomKeys, 'rk-2')
  })

  it('deleteOwnRoomKey usuwa wpisy pokoju i wersji', async () => {
    const client = makeClient()
    const listSpy = vi.spyOn(client, 'list').mockResolvedValueOnce({
      items: [{ id: 'rk-9' }],
      page: 1,
      perPage: 10,
      totalItems: 1,
      totalPages: 1,
    })
    const removeSpy = vi.spyOn(client, 'remove').mockResolvedValue(undefined)
    const transport = createChatKeyTransport(client, 'user-1')

    await transport.deleteOwnRoomKey('room-1', 5)
    expect(listSpy).toHaveBeenCalledWith(COLLECTIONS.chatRoomKeys, {
      query: {
        filter: 'user = "user-1" && room = "room-1" && key_version = 5',
        perPage: '10',
      },
    })
    expect(removeSpy).toHaveBeenCalledTimes(1)
    expect(removeSpy).toHaveBeenCalledWith(COLLECTIONS.chatRoomKeys, 'rk-9')
  })

  it('getPublicKey zwraca wartość lub null', async () => {
    const client = makeClient()
    const listSpy = vi.spyOn(client, 'list')
    const transport = createChatKeyTransport(client, 'user-1')

    listSpy.mockResolvedValueOnce({
      items: [{ id: 'uk-1', public_key: 'pub-1' }],
      page: 1,
      perPage: 1,
      totalItems: 1,
      totalPages: 1,
    })
    expect(await transport.getPublicKey()).toBe('pub-1')
    expect(listSpy).toHaveBeenCalledWith(COLLECTIONS.chatUserKeys, {
      query: { filter: 'user = "user-1"', perPage: '1' },
    })

    listSpy.mockResolvedValueOnce({
      items: [],
      page: 1,
      perPage: 1,
      totalItems: 0,
      totalPages: 0,
    })
    expect(await transport.getPublicKey()).toBeNull()
  })

  it('getBackup zwraca wartość lub null', async () => {
    const client = makeClient()
    const listSpy = vi.spyOn(client, 'list')
    const transport = createChatKeyTransport(client, 'user-1')

    listSpy.mockResolvedValueOnce({
      items: [{ id: 'bk-1', blob: 'encrypted-blob' }],
      page: 1,
      perPage: 1,
      totalItems: 1,
      totalPages: 1,
    })
    expect(await transport.getBackup()).toBe('encrypted-blob')

    listSpy.mockResolvedValueOnce({
      items: [],
      page: 1,
      perPage: 1,
      totalItems: 0,
      totalPages: 0,
    })
    expect(await transport.getBackup()).toBeNull()
  })

  it.each([
    {
      format: 'nie-JSON',
      blob: '{uszkodzony',
      code: 'unsupported',
    },
    {
      format: 'zła długość zaszyfrowanego klucza',
      blob: JSON.stringify({ v: 1, iter: 100_000, salt: 'AA', iv: 'AA', ct: 'AA' }),
      code: 'bad_passphrase',
    },
  ])('getBackup przekazuje $format, a restoreIdentity zgłasza $code', async ({ blob, code }) => {
    const client = makeClient()
    vi.spyOn(client, 'list').mockResolvedValueOnce({
      items: [{ id: 'bk-1', blob }],
      page: 1,
      perPage: 1,
      totalItems: 1,
      totalPages: 1,
    })
    const transport = createChatKeyTransport(client, 'user-1')

    expect(await transport.getBackup()).toBe(blob)
    await expect(restoreIdentity(blob, 'AAAAA-BBBBB-CCCCC-DDDDD')).rejects.toMatchObject({
      name: 'ChatCryptoError',
      code,
    })
  })

  it('publishPublicKey aktualizuje istniejący rekord lub tworzy nowy', async () => {
    const client = makeClient()
    const listSpy = vi.spyOn(client, 'list')
    const updateSpy = vi.spyOn(client, 'update').mockResolvedValue({ id: 'uk-1' })
    const createSpy = vi.spyOn(client, 'create').mockResolvedValue({ id: 'uk-2' })
    const transport = createChatKeyTransport(client, 'user-1')

    listSpy.mockResolvedValueOnce({
      items: [{ id: 'uk-1' }],
      page: 1,
      perPage: 1,
      totalItems: 1,
      totalPages: 1,
    })
    await transport.publishPublicKey('pub-new')
    expect(updateSpy).toHaveBeenCalledWith(COLLECTIONS.chatUserKeys, 'uk-1', { public_key: 'pub-new' })
    expect(createSpy).not.toHaveBeenCalled()

    listSpy.mockResolvedValueOnce({
      items: [],
      page: 1,
      perPage: 1,
      totalItems: 0,
      totalPages: 0,
    })
    await transport.publishPublicKey('pub-new')
    expect(createSpy).toHaveBeenCalledWith(COLLECTIONS.chatUserKeys, {
      user: 'user-1',
      public_key: 'pub-new',
    })
  })

  it('saveBackup aktualizuje istniejący rekord lub tworzy nowy', async () => {
    const client = makeClient()
    const listSpy = vi.spyOn(client, 'list')
    const updateSpy = vi.spyOn(client, 'update').mockResolvedValue({ id: 'bk-1' })
    const createSpy = vi.spyOn(client, 'create').mockResolvedValue({ id: 'bk-2' })
    const transport = createChatKeyTransport(client, 'user-1')

    listSpy.mockResolvedValueOnce({
      items: [{ id: 'bk-1' }],
      page: 1,
      perPage: 1,
      totalItems: 1,
      totalPages: 1,
    })
    await transport.saveBackup('blob-1')
    expect(updateSpy).toHaveBeenCalledWith(COLLECTIONS.chatKeyBackups, 'bk-1', { blob: 'blob-1' })
    expect(createSpy).not.toHaveBeenCalled()

    listSpy.mockResolvedValueOnce({
      items: [],
      page: 1,
      perPage: 1,
      totalItems: 0,
      totalPages: 0,
    })
    await transport.saveBackup('blob-2')
    expect(createSpy).toHaveBeenCalledWith(COLLECTIONS.chatKeyBackups, {
      user: 'user-1',
      blob: 'blob-2',
    })
  })
})

describe('createChatKeyTransport: auto-odzysk i passkey', () => {
  const rowPage = <T>(items: T[]) => ({ items, page: 1, perPage: 1, totalItems: items.length, totalPages: 1 })

  it('sealAutoRecovery wysyła payload i zwraca true', async () => {
    const client = makeClient()
    const postSpy = vi.spyOn(client, 'post').mockResolvedValueOnce({ ok: true, kekVersion: 1 })
    const transport = createChatKeyTransport(client, 'user-1')

    expect(await transport.sealAutoRecovery!('CODE')).toBe(true)
    expect(postSpy).toHaveBeenCalledWith('/api/ordynariat/chat/e2ee/auto-recovery/seal', {
      payload: 'CODE',
    })
  })

  it.each([400, 403, 404, 429, 503])('sealAutoRecovery zwraca false dla %i', async (status) => {
    const client = makeClient()
    vi.spyOn(client, 'post').mockRejectedValueOnce(new ApiError('niedostępne', status))
    expect(await createChatKeyTransport(client, 'user-1').sealAutoRecovery!('CODE')).toBe(false)
  })

  it('sealAutoRecovery rzuca dla 500 i błędu sieci', async () => {
    const client = makeClient()
    const postSpy = vi.spyOn(client, 'post')
    const transport = createChatKeyTransport(client, 'user-1')

    postSpy.mockRejectedValueOnce(new ApiError('Błąd serwera', 500))
    await expect(transport.sealAutoRecovery!('CODE')).rejects.toBeInstanceOf(ApiError)
    postSpy.mockRejectedValueOnce(new Error('network'))
    await expect(transport.sealAutoRecovery!('CODE')).rejects.toThrow('network')
  })

  it('unsealAutoRecovery zwraca payload z odpowiedzi', async () => {
    sessionStorage.setItem('ordynariat_fresh_otp_at', String(Date.now()))
    const client = makeClient()
    const postSpy = vi.spyOn(client, 'post').mockResolvedValueOnce({ payload: 'CODE', kekVersion: 1 })
    const transport = createChatKeyTransport(client, 'user-1')

    expect(await transport.unsealAutoRecovery!()).toBe('CODE')
    expect(postSpy).toHaveBeenCalledWith('/api/ordynariat/chat/e2ee/auto-recovery/unseal', {})
  })

  it.each([403, 404, 429, 503])('unsealAutoRecovery zwraca null dla %i', async (status) => {
    sessionStorage.setItem('ordynariat_fresh_otp_at', String(Date.now()))
    const client = makeClient()
    vi.spyOn(client, 'post').mockRejectedValueOnce(new ApiError('niedostępne', status))
    expect(await createChatKeyTransport(client, 'user-1').unsealAutoRecovery!()).toBeNull()
  })

  it('unsealAutoRecovery rzuca dla 500', async () => {
    sessionStorage.setItem('ordynariat_fresh_otp_at', String(Date.now()))
    const client = makeClient()
    vi.spyOn(client, 'post').mockRejectedValueOnce(new ApiError('Błąd serwera', 500))
    await expect(createChatKeyTransport(client, 'user-1').unsealAutoRecovery!()).rejects.toBeInstanceOf(
      ApiError,
    )
  })

  it('unsealAutoRecovery bez świeżego OTP w sessionStorage nie wysyła żądania', async () => {
    const client = makeClient()
    const postSpy = vi.spyOn(client, 'post')
    const transport = createChatKeyTransport(client, 'user-1')

    sessionStorage.removeItem('ordynariat_fresh_otp_at')
    expect(await transport.unsealAutoRecovery!()).toBeNull()

    sessionStorage.setItem('ordynariat_fresh_otp_at', String(Date.now() - 5 * 60 * 1000 - 1))
    expect(await transport.unsealAutoRecovery!()).toBeNull()

    sessionStorage.setItem('ordynariat_fresh_otp_at', 'nie-liczba')
    expect(await transport.unsealAutoRecovery!()).toBeNull()

    expect(postSpy).not.toHaveBeenCalled()
  })

  it('unsealAutoRecovery ze świeżym OTP woła serwer i czyści znacznik po sukcesie', async () => {
    sessionStorage.setItem('ordynariat_fresh_otp_at', String(Date.now()))
    const client = makeClient()
    const postSpy = vi.spyOn(client, 'post').mockResolvedValueOnce({ payload: 'CODE' })
    const transport = createChatKeyTransport(client, 'user-1')

    expect(await transport.unsealAutoRecovery!()).toBe('CODE')
    expect(postSpy).toHaveBeenCalledTimes(1)
    expect(sessionStorage.getItem('ordynariat_fresh_otp_at')).toBeNull()
  })

  it('disableAutoRecovery wysyła DELETE na endpoint z tokenem', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ ok: true, autoRecoveryEnabled: false }), { status: 200 }),
      )
    vi.stubGlobal('fetch', fetchMock)
    try {
      await createChatKeyTransport(makeClient(), 'user-1').disableAutoRecovery!()
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
      expect(url).toBe('http://127.0.0.1:8090/api/ordynariat/chat/e2ee/auto-recovery')
      expect(init.method).toBe('DELETE')
      expect((init.headers as Record<string, string>).Authorization).toBe('jwt-user')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('savePasskeyBackup aktualizuje lub tworzy rekord kopii', async () => {
    const client = makeClient()
    const listSpy = vi.spyOn(client, 'list')
    const updateSpy = vi.spyOn(client, 'update').mockResolvedValue({ id: 'bk-1' })
    const createSpy = vi.spyOn(client, 'create').mockResolvedValue({ id: 'bk-2' })
    const transport = createChatKeyTransport(client, 'user-1')
    const input = { passkeyBlob: 'prf-blob', credentialId: 'cred-1' }

    listSpy.mockResolvedValueOnce(rowPage([{ id: 'bk-1' }]))
    await transport.savePasskeyBackup!(input)
    expect(updateSpy).toHaveBeenCalledWith(COLLECTIONS.chatKeyBackups, 'bk-1', {
      passkey_blob: 'prf-blob',
      passkey_credential_id: 'cred-1',
    })

    listSpy.mockResolvedValueOnce(rowPage([]))
    await transport.savePasskeyBackup!(input)
    expect(createSpy).toHaveBeenCalledWith(COLLECTIONS.chatKeyBackups, {
      user: 'user-1',
      passkey_blob: 'prf-blob',
      passkey_credential_id: 'cred-1',
    })
  })

  it('getPasskeyBackup zwraca parę blob/credentialId albo null', async () => {
    const client = makeClient()
    const listSpy = vi.spyOn(client, 'list')
    const transport = createChatKeyTransport(client, 'user-1')

    listSpy.mockResolvedValueOnce(
      rowPage([{ id: 'bk-1', passkey_blob: 'prf-blob', passkey_credential_id: 'cred-1' }]),
    )
    expect(await transport.getPasskeyBackup!()).toEqual({
      passkeyBlob: 'prf-blob',
      credentialId: 'cred-1',
    })

    listSpy.mockResolvedValueOnce(rowPage([{ id: 'bk-1', passkey_blob: 'prf-blob' }]))
    expect(await transport.getPasskeyBackup!()).toBeNull()

    listSpy.mockResolvedValueOnce(rowPage([]))
    expect(await transport.getPasskeyBackup!()).toBeNull()
  })

  it('getBackupStatus raportuje kopię, auto-odzysk i passkey', async () => {
    const client = makeClient()
    const listSpy = vi.spyOn(client, 'list')
    const transport = createChatKeyTransport(client, 'user-1')

    listSpy.mockResolvedValueOnce(
      rowPage([{ id: 'bk-1', blob: 'b', passkey_blob: 'p', auto_recovery_enabled: true }]),
    )
    expect(await transport.getBackupStatus!()).toEqual({
      hasBackup: true,
      autoRecoveryEnabled: true,
      hasPasskey: true,
    })

    listSpy.mockResolvedValueOnce(rowPage([]))
    expect(await transport.getBackupStatus!()).toEqual({
      hasBackup: false,
      autoRecoveryEnabled: false,
      hasPasskey: false,
    })
  })
})
