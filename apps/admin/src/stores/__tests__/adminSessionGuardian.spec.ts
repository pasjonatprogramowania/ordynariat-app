/**
 * Rola opiekuna w sesji panelu (ADR-0042): `isGuardian`, `isStaff`, `canEdit`.
 * Opiekun to personel bez prawa zapisu (read-only + aktualności w UI).
 */
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import type { User } from '@ordynariat/shared'
import { useAdminSessionStore } from '../adminSession'

const base: User = {
  id: 'u1',
  email: 'osoba@example.com',
  role: 'user',
  consentMarketing: false,
}

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})

describe('adminSession: rola opiekuna (ADR-0042)', () => {
  it('opiekun: isGuardian i isStaff true, canEdit i isAdmin false', () => {
    const session = useAdminSessionStore()
    session.user = { ...base, role: 'opiekun', guardianGroup: 'g1' }

    expect(session.isGuardian).toBe(true)
    expect(session.isStaff).toBe(true)
    expect(session.canEdit).toBe(false)
    expect(session.isAdmin).toBe(false)
  })

  it('admin: isStaff i canEdit true, isGuardian false', () => {
    const session = useAdminSessionStore()
    session.user = { ...base, role: 'admin' }

    expect(session.isGuardian).toBe(false)
    expect(session.isStaff).toBe(true)
    expect(session.canEdit).toBe(true)
    expect(session.isAdmin).toBe(true)
  })

  it('zwykły user: ani staff, ani opiekun, ani zapis', () => {
    const session = useAdminSessionStore()
    session.user = { ...base, role: 'user' }

    expect(session.isGuardian).toBe(false)
    expect(session.isStaff).toBe(false)
    expect(session.canEdit).toBe(false)
    expect(session.isAdmin).toBe(false)
  })

  it('brak sesji: wszystko false', () => {
    const session = useAdminSessionStore()

    expect(session.isGuardian).toBe(false)
    expect(session.isStaff).toBe(false)
    expect(session.canEdit).toBe(false)
  })
})
