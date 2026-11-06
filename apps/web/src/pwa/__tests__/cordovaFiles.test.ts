import { describe, expect, it, vi } from 'vitest'
import { isCordovaApp, shareFile } from '@ordynariat/shared/cordova/files'

type MutableWindow = Window & { cordova?: unknown }

const setCordova = (value: unknown): void => {
  ;(window as MutableWindow).cordova = value
}

const setShare = (
  canShare: ((data?: ShareData) => boolean) | undefined,
  share: ((data?: ShareData) => Promise<void>) | undefined,
): void => {
  Object.defineProperty(navigator, 'canShare', { value: canShare, configurable: true })
  Object.defineProperty(navigator, 'share', { value: share, configurable: true })
}

describe('cordova files', () => {
  it('rozpoznaje Cordovę po obiekcie window.cordova', () => {
    setCordova({})
    expect(isCordovaApp()).toBe(true)
    delete (window as MutableWindow).cordova
    expect(isCordovaApp()).toBe(false)
  })

  it('bez Web Share API zwraca unsupported', async () => {
    setShare(undefined, undefined)
    await expect(shareFile('a.csv', new Blob(['a']))).resolves.toBe('unsupported')
  })

  it('nie udaje zapisu, gdy canShare odrzuca pliki', async () => {
    setShare(
      () => false,
      async () => undefined,
    )
    await expect(shareFile('a.csv', new Blob(['a']))).resolves.toBe('unsupported')
  })

  it('zwraca shared dopiero po rozwiązaniu systemowego arkusza', async () => {
    const share = vi.fn(async () => undefined)
    setShare(() => true, share)
    await expect(shareFile('a.csv', new Blob(['a']))).resolves.toBe('shared')
    expect(share).toHaveBeenCalledTimes(1)
  })

  it('anulowanie przez użytkownika nie jest błędem', async () => {
    setShare(
      () => true,
      async () => {
        throw new DOMException('cancel', 'AbortError')
      },
    )
    await expect(shareFile('a.csv', new Blob(['a']))).resolves.toBe('cancelled')
  })

  it('błąd arkusza zwraca failed, nie shared', async () => {
    setShare(
      () => true,
      async () => {
        throw new Error('boom')
      },
    )
    await expect(shareFile('a.csv', new Blob(['a']))).resolves.toBe('failed')
  })
})
