import { describe, expect, it } from 'vitest'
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
