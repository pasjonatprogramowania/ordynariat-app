import { afterEach, describe, expect, it, vi } from 'vitest'
import { fileToWebP } from '../media'

describe('fileToWebP (bezpieczny fallback dla iOS/Safari)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  const mockCanvas = (mimeType: string, size: number) => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 100, height: 100, close: vi.fn() }))
    const origCreateElement = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag !== 'canvas') return origCreateElement(tag)
      return {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage: vi.fn() }),
        toBlob: (cb: (blob: Blob | null) => void) => {
          cb(new Blob([new Uint8Array(size)], { type: mimeType }))
        },
      } as unknown as HTMLCanvasElement
    })
  }

  it('zwraca oryginał gdy przeglądarka (Safari) wyemituje image/png zamiast image/webp', async () => {
    mockCanvas('image/png', 120)
    const source = new File([new Uint8Array(500)], 'photo.jpg', { type: 'image/jpeg' })
    const result = await fileToWebP(source)
    expect(result).toBe(source)
  })

  it('zwraca oryginał gdy skonwertowany WebP jest większy lub równy oryginałowi', async () => {
    mockCanvas('image/webp', 600)
    const source = new File([new Uint8Array(500)], 'photo.jpg', { type: 'image/jpeg' })
    const result = await fileToWebP(source)
    expect(result).toBe(source)
  })

  it('zwraca nowy plik .webp gdy konwersja zmniejsza rozmiar', async () => {
    mockCanvas('image/webp', 120)
    const source = new File([new Uint8Array(500)], 'photo.jpg', { type: 'image/jpeg' })
    const result = await fileToWebP(source)
    expect(result.name).toBe('photo.webp')
    expect(result.type).toBe('image/webp')
    expect(result.size).toBe(120)
  })
})
