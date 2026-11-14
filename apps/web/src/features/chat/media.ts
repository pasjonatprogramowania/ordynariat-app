/** Konwersja mediów po stronie klienta (ADR-0048): obrazy→WebP, audio/wideo→WebM (best-effort), pobranie WebP→PNG lokalnie. */

export async function fileToWebP(file: File, quality = 0.82): Promise<File> {
  if (!file.type.startsWith('image/')) return file
  // GIF/SVG zostawiamy bez konwersji (animacja/wektor)
  if (file.type === 'image/gif' || file.type === 'image/svg+xml') return file
  try {
    const bitmap = await createImageBitmap(file)
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    const blob: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality))
    if (!blob || blob.type !== 'image/webp' || blob.size >= file.size) return file
    const name = file.name.replace(/\.[^.]+$/, '') + '.webp'
    return new File([blob], name, { type: 'image/webp' })
  } catch {
    return file
  }
}

/** Best-effort transkodowanie audio/wideo do WebM. Gdy nieobsługiwane lub błąd — zwraca oryginał. */
export async function fileToWebM(file: File): Promise<File> {
  if (!file.type.startsWith('audio/') && !file.type.startsWith('video/')) return file
  if (file.type === 'video/webm' || file.type === 'audio/webm') return file
  try {
    if (typeof MediaRecorder === 'undefined') return file
    const streamUrl = URL.createObjectURL(file)
    const el = document.createElement(file.type.startsWith('video/') ? 'video' : 'audio') as HTMLMediaElement
    el.muted = true
    el.src = streamUrl
    await new Promise<void>((resolve, reject) => {
      el.onloadedmetadata = () => resolve()
      el.onerror = () => reject(new Error('load'))
    })
    const capture =
      (el as HTMLVideoElement & { captureStream?: () => MediaStream }).captureStream?.() ||
      (el as HTMLMediaElement & { mozCaptureStream?: () => MediaStream }).mozCaptureStream?.()
    if (!capture) {
      URL.revokeObjectURL(streamUrl)
      return file
    }
    const mime = file.type.startsWith('video/') ? 'video/webm;codecs=vp8,opus' : 'audio/webm;codecs=opus'
    const chosen = MediaRecorder.isTypeSupported?.(mime)
      ? mime
      : MediaRecorder.isTypeSupported?.('video/webm')
        ? 'video/webm'
        : 'audio/webm'
    if (MediaRecorder.isTypeSupported && !MediaRecorder.isTypeSupported(chosen)) {
      URL.revokeObjectURL(streamUrl)
      return file
    }
    const chunks: BlobPart[] = []
    const rec = new MediaRecorder(capture, { mimeType: chosen })
    const done = new Promise<Blob>((resolve, reject) => {
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size) chunks.push(e.data)
      }
      rec.onerror = () => reject(new Error('rec'))
      rec.onstop = () => resolve(new Blob(chunks, { type: chosen.split(';')[0] }))
    })
    rec.start(250)
    await el.play().catch(() => {})
    await new Promise<void>((resolve) => {
      el.onended = () => resolve()
      setTimeout(resolve, Math.min(120000, (el.duration || 30) * 1000 + 500))
    })
    try {
      rec.stop()
    } catch {
      /* ignore */
    }
    const blob = await done
    URL.revokeObjectURL(streamUrl)
    if (!blob || blob.size === 0) return file
    const name = file.name.replace(/\.[^.]+$/, '') + '.webm'
    return new File([blob], name, { type: chosen.split(';')[0] || 'video/webm' })
  } catch {
    return file
  }
}

export async function downloadAsPng(url: string, filename = 'image.png'): Promise<void> {
  const res = await fetch(url)
  const blob = await res.blob()
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Brak canvas')
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()
  const png: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!png) throw new Error('Konwersja nie powiodła się')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(png)
  a.download = filename.replace(/\.webp$/i, '.png')
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export function isWebpName(name: string): boolean {
  return /\.webp$/i.test(name)
}

export function isWebmName(name: string): boolean {
  return /\.webm$/i.test(name)
}
