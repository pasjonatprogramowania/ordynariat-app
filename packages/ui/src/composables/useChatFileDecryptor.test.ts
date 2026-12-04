/**
 * Odszyfrowanie załączników czatu do `objectURL` (ADR-0062): zdjęcia z miniatury, pełny plik na żądanie,
 * małe pliki same; limit bajtów z prawdziwego szyfrogramu (nie z deklarowanego `size`), sprzątanie
 * po `dispose` także dla pobrań w toku.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decryptAttachment, encryptAttachment } from '@ordynariat/api-client'
import type { ChatMessage, EncryptedFileMeta } from '@ordynariat/shared'
import { AUTO_DECRYPT_MAX_BYTES, createChatFileDecryptor } from './useChatFileDecryptor.js'

const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0))
}

const message = (files: EncryptedFileMeta[], attachments: string[]): ChatMessage => ({
  id: 'm1',
  room: 'r1',
  author: 'a',
  authorName: 'A',
  body: '',
  type: 'file',
  attachments,
  encryptedFiles: files,
  linkUrls: [],
  dmParticipants: [],
  mentions: [],
  pilgrimage: 'p',
})

let created: string[]
let revoked: string[]

beforeEach(() => {
  created = []
  revoked = []
  let n = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:test/${++n}`
    created.push(url)
    return url
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
    revoked.push(url)
  })
})
afterEach(() => vi.restoreAllMocks())

const setup = async (
  file: Blob,
  opts: { name: string; thumb?: Blob },
  fetchOverride?: (name: string, blob: Blob | undefined) => Promise<Response> | Response,
) => {
  const { meta, blobs } = await encryptAttachment(file, { index: 0, ...opts })
  const stored = blobs.map((b) => `${b.name.replace('.bin', '')}_abcdefghij.bin`)
  const byName = new Map(stored.map((name, i) => [name, blobs[i]!.blob]))
  const fetchImpl = vi.fn(async (url: string) => {
    const name = url.split('/').at(-1)!
    const blob = byName.get(name)
    if (fetchOverride) return fetchOverride(name, blob)
    return blob ? new Response(blob) : new Response('brak', { status: 404 })
  })
  const decryptor = createChatFileDecryptor({
    fileUrl: (_m, filename) => `https://api.example.org/files/m1/${filename}`,
    decrypt: decryptAttachment,
    fetchImpl,
  })
  return { meta, msg: message([meta], stored), fetchImpl, decryptor }
}

const fetched = (fetchImpl: ReturnType<typeof vi.fn>) =>
  fetchImpl.mock.calls.map((c) => String(c[0]).split('/').at(-1))

describe('createChatFileDecryptor', () => {
  it('zdjęcie: samo pobiera tylko miniaturę; pełny plik dopiero na żądanie (otwarcie)', async () => {
    const { meta, msg, fetchImpl, decryptor } = await setup(new Blob(['IMG'], { type: 'image/png' }), {
      name: 'foto.png',
      thumb: new Blob(['TH'], { type: 'image/webp' }),
    })
    expect(decryptor.thumbUrl(msg, meta)).toBe('')
    decryptor.url(msg, meta)
    await flush()
    expect(fetched(fetchImpl)).toEqual(['thumb0_abcdefghij.bin'])
    expect(decryptor.thumbUrl(msg, meta)).toBe(created[0])
    expect(decryptor.url(msg, meta)).toBe('')
    expect(decryptor.state(msg, meta)).toBe('idle')

    decryptor.request(msg, meta)
    await flush()
    expect(fetched(fetchImpl)).toEqual(['thumb0_abcdefghij.bin', 'file0_abcdefghij.bin'])
    expect(decryptor.state(msg, meta)).toBe('ready')
    expect(decryptor.url(msg, meta)).toBe(created[1])
  })

  it('odszyfrowany Blob ma oryginalną treść i typ z koperty; blobFor zwraca go po URL-u', async () => {
    const { meta, msg, decryptor } = await setup(new Blob(['%PDF-plan'], { type: 'application/pdf' }), {
      name: 'plan.pdf',
    })
    decryptor.url(msg, meta)
    await flush()
    const blob = decryptor.blobFor(decryptor.url(msg, meta))
    expect(blob?.type).toBe('application/pdf')
    expect(await blob!.text()).toBe('%PDF-plan')
  })

  it('duży plik (nie zdjęcie) czeka na żądanie użytkownika', async () => {
    const { meta, msg, fetchImpl, decryptor } = await setup(new Blob(['V'], { type: 'video/mp4' }), {
      name: 'film.mp4',
    })
    const big = { ...meta, size: AUTO_DECRYPT_MAX_BYTES + 1 }
    expect(decryptor.url(msg, big)).toBe('')
    await flush()
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(decryptor.state(msg, big)).toBe('idle')
  })

  it('zaniżony `size` w kopercie: szyfrogram dłuższy niż zapowiedziany → błąd, bez objectURL', async () => {
    const { meta, msg, decryptor } = await setup(new Blob(['x'.repeat(5000)], { type: 'application/pdf' }), {
      name: 'plan.pdf',
    })
    const lying = { ...meta, size: 1 }
    decryptor.url(msg, lying)
    await flush()
    expect(decryptor.state(msg, lying)).toBe('error')
    expect(created).toEqual([])
  })

  it('błąd pobrania → stan error, bez wyjątku w renderze; ponowienie z błędu jest możliwe', async () => {
    const { meta, decryptor, fetchImpl } = await setup(new Blob(['x']), { name: 'x.txt' })
    const broken = message([meta], ['file0_zzzzzzzzzz.bin'])
    expect(decryptor.url(broken, meta)).toBe('')
    await flush()
    expect(decryptor.state(broken, meta)).toBe('error')
    decryptor.request(broken, meta)
    await flush()
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('miniatura nie przyszła: zdjęcie ≤ 25 MB pokazuje się z pełnego pliku', async () => {
    const { meta, msg, fetchImpl, decryptor } = await setup(
      new Blob(['IMG'], { type: 'image/png' }),
      { name: 'foto.png', thumb: new Blob(['TH'], { type: 'image/webp' }) },
      (name, blob) =>
        name.startsWith('thumb') || !blob ? new Response('brak', { status: 404 }) : new Response(blob),
    )
    decryptor.thumbUrl(msg, meta)
    await flush()
    expect(fetched(fetchImpl)).toEqual(['thumb0_abcdefghij.bin', 'file0_abcdefghij.bin'])
    expect(decryptor.thumbUrl(msg, meta)).toBe(created[0])
  })

  it('beforeFetch (świeży token plików) przed każdym pobraniem, adres liczony po nim', async () => {
    let token = 'old'
    const { meta, blobs } = await encryptAttachment(new Blob(['x'], { type: 'text/plain' }), {
      index: 0,
      name: 'a.txt',
    })
    const fetchImpl = vi.fn(async (_url: string) => new Response(blobs[0]!.blob))
    const decryptor = createChatFileDecryptor({
      fileUrl: (_m, filename) => `https://api.example.org/files/m1/${filename}?token=${token}`,
      decrypt: decryptAttachment,
      fetchImpl,
      beforeFetch: async () => {
        token = 'fresh'
      },
    })
    decryptor.url(message([meta], ['file0_abcdefghij.bin']), meta)
    await flush()
    expect(fetchImpl.mock.calls[0]?.[0]).toContain('token=fresh')
  })

  it('dispose zwalnia wszystkie objectURL', async () => {
    const { meta, msg, decryptor } = await setup(new Blob(['IMG'], { type: 'image/png' }), {
      name: 'foto.png',
      thumb: new Blob(['TH'], { type: 'image/webp' }),
    })
    decryptor.thumbUrl(msg, meta)
    decryptor.request(msg, meta)
    await flush()
    expect(created).toHaveLength(2)
    decryptor.dispose()
    expect([...revoked].sort()).toEqual([...created].sort())
  })

  it('dispose w trakcie pobierania: wynik spóźnionego pobrania nie zostaje w pamięci', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => (release = r))
    const { meta, msg, decryptor } = await setup(
      new Blob(['%PDF-x'], { type: 'application/pdf' }),
      { name: 'x.pdf' },
      async (_name, blob) => {
        await gate
        return new Response(blob!)
      },
    )
    decryptor.url(msg, meta)
    await flush()
    decryptor.dispose()
    release()
    await flush()
    expect(created.every((u) => revoked.includes(u))).toBe(true)
    expect(decryptor.url(msg, meta)).toBe('')
  })

  it('typ image/* spoza bezpiecznych (HEIC) z miniaturą: pełny plik pobiera się sam, miniatura nie udaje oryginału', async () => {
    const { meta, msg, fetchImpl, decryptor } = await setup(new Blob(['HEIC'], { type: 'image/heic' }), {
      name: 'IMG_1234.HEIC',
      thumb: new Blob(['TH'], { type: 'image/webp' }),
    })
    decryptor.url(msg, meta)
    await flush()
    expect(fetched(fetchImpl)).toContain('file0_abcdefghij.bin')
  })
})
