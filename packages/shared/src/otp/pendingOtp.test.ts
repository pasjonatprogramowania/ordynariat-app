import { describe, expect, it } from 'vitest'
import { OTP_TTL_MINUTES } from '../constants.js'
import {
  pendingOtpExpiresAt,
  pendingOtpKey,
  readPendingOtp,
  writePendingOtp,
  type PendingOtp,
} from './pendingOtp.js'

class MemoryStorage implements Storage {
  private readonly data = new Map<string, string>()

  get length(): number {
    return this.data.size
  }

  clear(): void {
    this.data.clear()
  }

  getItem(key: string): string | null {
    return this.data.get(key) ?? null
  }

  key(index: number): string | null {
    return [...this.data.keys()][index] ?? null
  }

  removeItem(key: string): void {
    this.data.delete(key)
  }

  setItem(key: string, value: string): void {
    this.data.set(key, value)
  }
}

const pending = (overrides: Partial<PendingOtp> = {}): PendingOtp => ({
  email: 'a@example.com',
  otpId: 'otp-1',
  resendAvailableAt: 1_000,
  expiresAt: 20_000,
  ...overrides,
})

describe('pendingOtp: localStorage z TTL', () => {
  it('zapisuje i odczytuje wpis w przestrzeni aplikacji', () => {
    const storage = new MemoryStorage()
    writePendingOtp(storage, pending(), 'web')

    expect(storage.getItem(pendingOtpKey('web'))).not.toBeNull()
    expect(storage.getItem(pendingOtpKey('admin'))).toBeNull()
    expect(readPendingOtp(storage, 'web', 5_000)).toEqual(pending())
  })

  it('TTL wynosi 15 minut', () => {
    expect(pendingOtpExpiresAt(1_000) - 1_000).toBe(OTP_TTL_MINUTES * 60 * 1000)
  })

  it('usuwa wpis po wygaśnięciu i zwraca null', () => {
    const storage = new MemoryStorage()
    writePendingOtp(storage, pending(), 'admin')

    expect(readPendingOtp(storage, 'admin', 20_000)).toBeNull()
    expect(storage.getItem(pendingOtpKey('admin'))).toBeNull()
  })

  it('ignoruje uszkodzony albo obcy kształt', () => {
    const storage = new MemoryStorage()
    storage.setItem(pendingOtpKey(), '{"email":42}')

    expect(readPendingOtp(storage)).toBeNull()
  })

  it('czyści wpis przez writePendingOtp(null)', () => {
    const storage = new MemoryStorage()
    writePendingOtp(storage, pending())
    writePendingOtp(storage, null)

    expect(storage.getItem(pendingOtpKey())).toBeNull()
  })
})
