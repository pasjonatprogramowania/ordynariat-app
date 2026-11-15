import { describe, expect, it, vi, afterEach } from 'vitest'
import { copyText } from './clipboard'

const stubClipboard = (impl: (() => Promise<void>) | null) => {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: impl ? { writeText: impl } : undefined,
  })
}

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('copyText', () => {
  it('kopiuje przez Clipboard API, gdy jest dostępne', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    stubClipboard(writeText)
    await expect(copyText('Zbiórka o 8:00')).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledWith('Zbiórka o 8:00')
  })

  it('spada na textarea, gdy Clipboard API odmawia', async () => {
    stubClipboard(() => Promise.reject(new Error('denied')))
    const exec = vi.fn().mockReturnValue(true)
    Object.defineProperty(document, 'execCommand', { configurable: true, value: exec })
    await expect(copyText('treść')).resolves.toBe(true)
    expect(exec).toHaveBeenCalledWith('copy')
    expect(document.body.querySelector('textarea')).toBeNull()
  })

  it('zwraca false, gdy obie drogi zawiodą', async () => {
    stubClipboard(() => Promise.reject(new Error('denied')))
    Object.defineProperty(document, 'execCommand', { configurable: true, value: undefined })
    await expect(copyText('treść')).resolves.toBe(false)
  })
})
