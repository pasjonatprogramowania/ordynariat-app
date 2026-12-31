import { afterEach, describe, expect, it, vi } from 'vitest'
import { toWebpFile } from './image'

describe('toWebpFile', () => {
  it('GIF zostaje bez konwersji (animacja)', async () => {
    const gif = new File(['x'], 'animacja.gif', { type: 'image/gif' })
    await expect(toWebpFile(gif)).resolves.toBe(gif)
  })

  it('plik, który nie jest obrazem, wraca bez zmian', async () => {
    const pdf = new File(['x'], 'regulamin.pdf', { type: 'application/pdf' })
    await expect(toWebpFile(pdf)).resolves.toBe(pdf)
  })

  it('brak canvasu w środowisku nie wywala wysyłki - zwraca oryginał', async () => {
    const png = new File(['x'], 'zdjecie.png', { type: 'image/png' })
    await expect(toWebpFile(png)).resolves.toBe(png)
  })
})

describe('Safari: canvas nie zapisuje WebP i po cichu daje PNG', () => {
  const setup = (writable: readonly string[]) => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 3200, height: 2400, close: () => {} }))
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: () => {} } as never)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done, type = 'image/png') =>
      done(new Blob(['x'], { type: writable.includes(type) ? type : 'image/png' })),
    )
  }
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it.each([
    ['zdjecie.jpg', 'image/jpeg', 'zdjecie.jpg', 'image/jpeg'],
    // JPEG nie ma przezroczystości, więc grafika zostaje w PNG.
    ['logo.png', 'image/png', 'logo.png', 'image/png'],
  ])('%s: nazwa i typ zgadzają się z zawartością', async (name, type, outName, outType) => {
    setup(['image/jpeg'])
    const result = await toWebpFile(new File(['x'], name, { type }))
    expect([result.name, result.type]).toEqual([outName, outType])
  })

  it('przeglądarka z WebP nadal daje WebP', async () => {
    setup(['image/jpeg', 'image/webp'])
    const result = await toWebpFile(new File(['x'], 'zdjecie.jpg', { type: 'image/jpeg' }))
    expect([result.name, result.type]).toEqual(['zdjecie.webp', 'image/webp'])
  })
})
