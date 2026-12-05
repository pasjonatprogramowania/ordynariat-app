/**
 * Konwersja zdjęcia do WebP przed wysyłką (mniejszy plik, jeden format webowy).
 * GIF-y zostają bez zmian (animacja), a błąd konwersji nie blokuje wysyłki.
 */
export async function toWebpFile(file: File, maxSide = 1600, quality = 0.85): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    const context = canvas.getContext('2d')
    if (!context) {
      bitmap.close()
      return file
    }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', quality))
    if (!blob) return file
    const name = `${file.name.replace(/\.[^.]+$/, '')}.webp`
    return new File([blob], name, { type: 'image/webp' })
  } catch {
    return file
  }
}

/**
 * Miniatura zdjęcia do czatu E2E (ADR-0062): WebP ≤ 320 px, szyfrowana razem z plikiem.
 * Brak miniatury (`undefined`), gdy to nie zdjęcie albo konwersja się nie udała.
 */
export async function makeChatThumbnail(file: File): Promise<Blob | undefined> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return undefined
  const thumb = await toWebpFile(file, 320, 0.7)
  return thumb === file ? undefined : thumb
}

/**
 * Pobranie zdjęcia: przechowywane WebP jest lokalnie konwertowane do PNG.
 * Zwykłe pliki (PNG/JPG) pobieramy bez konwersji.
 */
export async function downloadImageAsPng(url: string, filename: string): Promise<void> {
  const res = await fetch(url)
  const blob = await res.blob()
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const context = canvas.getContext('2d')
  if (!context) {
    bitmap.close()
    throw new Error('Brak canvas')
  }
  context.drawImage(bitmap, 0, 0)
  bitmap.close()
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!png) throw new Error('Konwersja nie powiodła się')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(png)
  a.download = filename.replace(/\.webp$/i, '.png')
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
