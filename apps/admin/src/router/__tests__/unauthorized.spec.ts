import { describe, expect, it, vi } from 'vitest'
import { createUnauthorizedHandler } from '../unauthorized'

const deferred = () => {
  let resolve: (value?: unknown) => void = () => undefined
  const promise = new Promise<unknown>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('createUnauthorizedHandler', () => {
  it('pierwsze 401 kończy sesję i przekierowuje dokładnie raz', async () => {
    const logout = vi.fn()
    const pending = deferred()
    const replace = vi.fn(() => pending.promise)
    const handler = createUnauthorizedHandler({
      logout,
      isLoginRoute: () => false,
      currentPath: () => '/pielgrzymki/1/uczestnicy',
      replace,
    })

    handler()
    handler()

    expect(logout).toHaveBeenCalledTimes(2)
    expect(replace).toHaveBeenCalledTimes(1)
    expect(replace).toHaveBeenCalledWith({
      name: 'admin-login',
      query: { redirect: '/pielgrzymki/1/uczestnicy', reason: 'expired' },
    })

    pending.resolve()
    await pending.promise
    await Promise.resolve()

    handler()
    expect(replace).toHaveBeenCalledTimes(2)
  })

  it('na ekranie logowania nie przekierowuje ponownie', () => {
    const replace = vi.fn()
    const handler = createUnauthorizedHandler({
      logout: vi.fn(),
      isLoginRoute: () => true,
      currentPath: () => '/logowanie',
      replace,
    })

    handler()

    expect(replace).not.toHaveBeenCalled()
  })
})
