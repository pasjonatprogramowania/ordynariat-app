import { describe, expect, it, vi } from 'vitest'
import type { ChatAttendanceCheck, ChatAttendanceEntry } from '@ordynariat/shared'
import { PocketBaseClient } from '../client'
import { ApiError } from '../http'
import { ChatAttendanceRepository } from './attendanceRepo'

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
