import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyText } from '../clipboard'

const setClipboard = (writeText: ((text: string) => Promise<void>) | undefined): void => {
  Object.defineProperty(navigator, 'clipboard', {
    value: writeText ? { writeText } : undefined,
    configurable: true,
  })
}

afterEach(() => {
  vi.restoreAllMocks()
  setClipboard(undefined)
  document.body.innerHTML = ''
})

describe('copyText', () => {
  it('używa navigator.clipboard, gdy działa', async () => {
    const writeText = vi.fn(async () => undefined)
    setClipboard(writeText)
    await expect(copyText('treść')).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledWith('treść')
  })

  it('po odmowie schowka korzysta z textarea i execCommand', async () => {
    setClipboard(async () => {
      throw new Error('denied')
    })
    const exec = vi.fn(() => true)
    Object.defineProperty(document, 'execCommand', { value: exec, configurable: true })

    await expect(copyText('treść')).resolves.toBe(true)
    expect(exec).toHaveBeenCalledWith('copy')
    expect(document.querySelector('textarea')).toBeNull()
  })

  it('zwraca false, gdy obie ścieżki zawiodą — nie kłamie o sukcesie', async () => {
    setClipboard(undefined)
    Object.defineProperty(document, 'execCommand', { value: undefined, configurable: true })
    await expect(copyText('treść')).resolves.toBe(false)
  })
})
