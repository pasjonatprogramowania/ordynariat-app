import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatAttendanceCheck, ChatAttendanceEntry } from '@ordynariat/shared'
import { PocketBaseClient } from '../client'
import { ApiError, errorFromResponse } from '../http'
import { ChatAttendanceRepository } from './attendanceRepo'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const entry: ChatAttendanceEntry = {
  id: 'entry-1',
  check: 'check-1',
  user: 'u-1',
  userName: 'Jan Przykładowy',
  status: 'present',
  confirmedAt: '2026-12-15T07:55:00.000Z',
}

const check: ChatAttendanceCheck = {
  id: 'check-1',
  room: 'room-1',
  pilgrimage: 'pilgrimage-1',
  createdBy: 'u-2',
  title: 'Poranna obecność',
  deadline: '2026-12-15T08:00:00.000Z',
  status: 'open',
  entries: [entry],
}

describe('ChatAttendanceRepository (Z-24)', () => {
  it('list koduje room w query i zwraca checks', async () => {
    const client = new PocketBaseClient('http://127.0.0.1:8090', { token: 'jwt-user' })
    const getSpy = vi.spyOn(client, 'get').mockResolvedValueOnce({ items: [check] })
    const repo = new ChatAttendanceRepository(client)

    const res = await repo.list('pokój & 1')
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.data).toEqual([check])
    expect(getSpy).toHaveBeenCalledWith(
      `/api/ordynariat/chat/attendance?room=${encodeURIComponent('pokój & 1')}`,
    )
  })

  it('list zwraca pustą tablicę, gdy brak items', async () => {
    const client = new PocketBaseClient('http://127.0.0.1:8090', { token: 'jwt-user' })
    vi.spyOn(client, 'get').mockResolvedValueOnce({})
    const repo = new ChatAttendanceRepository(client)

    const res = await repo.list('room-1')
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.data).toEqual([])
  })

  it('list mapuje błąd 500 na ok:false', async () => {
    const client = new PocketBaseClient('http://127.0.0.1:8090', { token: 'jwt-user' })
    vi.spyOn(client, 'get').mockRejectedValueOnce(new ApiError('Błąd serwera', 500))
    const repo = new ChatAttendanceRepository(client)

    const res = await repo.list('room-1')
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error.status).toBe(500)
  })

  it('create wysyła input na endpoint i zwraca rekord', async () => {
    const client = new PocketBaseClient('http://127.0.0.1:8090', { token: 'jwt-user' })
    const postSpy = vi.spyOn(client, 'post').mockResolvedValueOnce(check)
    const repo = new ChatAttendanceRepository(client)
    const input = { room: 'room-1', title: 'Poranna obecność', deadline: check.deadline, userIds: ['u-1'] }

    const res = await repo.create(input)
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.data).toEqual(check)
    expect(postSpy).toHaveBeenCalledWith('/api/ordynariat/chat/attendance', input)
  })

  it('create mapuje błąd na ok:false', async () => {
    const client = new PocketBaseClient('http://127.0.0.1:8090', { token: 'jwt-user' })
    vi.spyOn(client, 'post').mockRejectedValueOnce(new ApiError('Błąd', 500))
    const repo = new ChatAttendanceRepository(client)

    const res = await repo.create({ room: 'room-1', title: 'x', deadline: '', userIds: [] })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error).toMatchObject({ status: 500, kind: 'server', retryable: false })
  })

  it.each([
    {
      status: 403,
      kind: 'forbidden',
      message: 'Brak uprawnień do tej operacji.',
      retryable: false,
    },
    {
      status: 404,
      kind: 'server',
      message: 'Nie znaleziono żądanego rekordu.',
      retryable: false,
    },
    {
      status: 409,
      kind: 'server',
      message: 'Rekord zmienił się na innym urządzeniu. Odśwież dane i spróbuj ponownie.',
      retryable: false,
    },
    {
      status: 429,
      kind: 'server',
      message: 'Zbyt wiele prób. Odczekaj do 1 minuty i spróbuj ponownie.',
      retryable: true,
    },
  ])('create mapuje błąd $status na pełny AppError', async ({ status, kind, message, retryable }) => {
    const client = new PocketBaseClient('https://api.example.com', { token: 'jwt-user' })
    vi.spyOn(client, 'post').mockRejectedValueOnce(errorFromResponse(status, null))
    const repo = new ChatAttendanceRepository(client)

    const res = await repo.create({ room: 'room-1', title: 'Obecność', deadline: '', userIds: [] })

    expect(res).toEqual({ ok: false, error: { kind, message, status, retryable } })
  })

  it('create mapuje domyślny timeout 3 s bez realnego oczekiwania', async () => {
    vi.useFakeTimers()
    const fetchSpy = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => {
              const error = new Error('Przerwano żądanie')
              error.name = 'AbortError'
              reject(error)
            },
            { once: true },
          )
        }),
    )
    vi.stubGlobal('fetch', fetchSpy)
    const client = new PocketBaseClient('https://api.example.com', { token: 'jwt-user' })
    const repo = new ChatAttendanceRepository(client)
    let settled = false
    const pending = repo.create({ room: 'room-1', title: 'Obecność', deadline: '', userIds: [] })
    void pending.finally(() => {
      settled = true
    })

    await vi.advanceTimersByTimeAsync(2999)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    const res = await pending

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(res).toEqual({
      ok: false,
      error: {
        kind: 'timeout',
        message: 'Serwer nie odpowiedział w czasie. Spróbuj ponownie.',
        status: undefined,
        retryable: true,
      },
    })
  })

  it('create mapuje błąd sieci na kind:network', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      }),
    )
    const client = new PocketBaseClient('https://api.example.com', { token: 'jwt-user' })
    const repo = new ChatAttendanceRepository(client)

    const res = await repo.create({ room: 'room-1', title: 'Obecność', deadline: '', userIds: [] })

    expect(res).toEqual({
      ok: false,
      error: {
        kind: 'network',
        message: 'Brak połączenia z internetem. Spróbuj ponownie.',
        status: undefined,
        retryable: true,
      },
    })
  })

  it('confirm koduje id i wysyła { code }', async () => {
    const client = new PocketBaseClient('http://127.0.0.1:8090', { token: 'jwt-user' })
    const postSpy = vi.spyOn(client, 'post').mockResolvedValueOnce(entry)
    const repo = new ChatAttendanceRepository(client)

    const res = await repo.confirm('check & 1', '1234')
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.data).toEqual(entry)
    expect(postSpy).toHaveBeenCalledWith(
      `/api/ordynariat/chat/attendance/${encodeURIComponent('check & 1')}/confirm`,
      { code: '1234' },
    )
  })

  it('confirm mapuje ApiError 400 na ok:false', async () => {
    const client = new PocketBaseClient('http://127.0.0.1:8090', { token: 'jwt-user' })
    vi.spyOn(client, 'post').mockRejectedValueOnce(new ApiError('Zły kod', 400, 'validation'))
    const repo = new ChatAttendanceRepository(client)

    const res = await repo.confirm('check-1', '0000')
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error.status).toBe(400)
  })
})
