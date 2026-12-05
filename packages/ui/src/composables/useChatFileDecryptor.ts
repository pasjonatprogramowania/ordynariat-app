/**
 * Załączniki czatu E2E (ADR-0062) w UI: szyfrogram z `fileUrl` → odszyfrowanie → `objectURL`.
 *
 * - zdjęcia: samo pobiera się tylko miniatura (`thumbUrl`); pełny plik przy otwarciu (`request`);
 *   bez miniatury (albo gdy nie przyszła) zdjęcie ≤ `AUTO_DECRYPT_MAX_BYTES` pobiera się w całości;
 * - inne pliki ≤ `AUTO_DECRYPT_MAX_BYTES` pobierają się same, większe czekają na `request()`;
 * - `size` z koperty pisze inny członek pokoju: strumień szyfrogramu jest ucinany na długości
 *   wynikającej z `size`, a odszyfrowany plik musi mieć dokładnie `size` bajtów;
 * - `decrypt` wstrzykiwany (aplikacje podają `decryptAttachment` z `@ordynariat/api-client`),
 *   więc `packages/ui` nie zależy od warstwy API;
 * - `dispose()` zwalnia wszystkie `objectURL`, także z pobrań, które skończą się później.
 */
import { reactive } from 'vue'
import {
  FILE_CHUNK_BYTES,
  FILE_TAG_BYTES,
  safeFileType,
  storedFileFor,
  type ChatMessage,
  type EncryptedFileMeta,
} from '@ordynariat/shared'

export const AUTO_DECRYPT_MAX_BYTES = 25 * 1024 * 1024

/**
 * Zdjęcie pokazywane z miniatury: typ z listy bezpiecznych, jak w `attachmentEntryKind`.
 * Inne `image/*` (HEIC, SVG) są zwykłym plikiem i pobierają się w całości.
 */
export const isPreviewImage = (meta: EncryptedFileMeta): boolean =>
  safeFileType(meta.type).startsWith('image/')
/** Miniatura WebP ≤ 320 px waży kilkadziesiąt kB; limit chroni przed „miniaturą” 200 MB. */
const THUMB_MAX_BYTES = 2 * 1024 * 1024

export type ChatFileState = 'idle' | 'loading' | 'ready' | 'error'

export interface ChatFileDecryptor {
  /** Pełny plik, gdy gotowy; inaczej `''`. Sam startuje tylko dla małych plików bez miniatury. */
  url(msg: ChatMessage, meta: EncryptedFileMeta): string
  /** Podgląd zdjęcia: miniatura, a gdy jej brak — pełny plik; inaczej `''`. */
  thumbUrl(msg: ChatMessage, meta: EncryptedFileMeta): string
  /** Stan pełnego pliku. */
  state(msg: ChatMessage, meta: EncryptedFileMeta): ChatFileState
  /** Pobranie pełnego pliku na żądanie (otwarcie, „Odszyfruj”, ponowienie po błędzie). */
  request(msg: ChatMessage, meta: EncryptedFileMeta): void
  /** Odszyfrowany `Blob` za `objectURL` (zapis przez arkusz udostępniania w Cordovie). */
  blobFor(url: string): Blob | undefined
  dispose(): void
}

export interface ChatFileDecryptorOptions {
  fileUrl: (msg: ChatMessage, filename: string) => string
  decrypt: (
    source: Blob | ReadableStream<Uint8Array>,
    meta: EncryptedFileMeta,
    which?: 'file' | 'thumb',
  ) => Promise<Blob>
  fetchImpl?: (url: string) => Promise<Response>
  /** Przed każdym pobraniem, np. `ensureFileToken()` — token plików żyje 180 s. */
  beforeFetch?: () => Promise<unknown>
}

/** Długość szyfrogramu dla `size` bajtów jawnego tekstu (pusty plik = jeden pusty kawałek). */
const cipherBytes = (size: number): number =>
  size + FILE_TAG_BYTES * Math.max(1, Math.ceil(size / FILE_CHUNK_BYTES))

const tooBig = () => new Error('Załącznik większy niż zapowiedziany w kopercie.')

/** Strumień kończy się błędem po przekroczeniu `max` bajtów — bez czytania reszty z sieci. */
const capStream = (body: ReadableStream<Uint8Array>, max: number): ReadableStream<Uint8Array> => {
  const reader = body.getReader()
  let total = 0
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read()
      if (done) return controller.close()
      total += value.byteLength
      if (total > max) {
        await reader.cancel()
        return controller.error(tooBig())
      }
      controller.enqueue(value)
    },
    cancel: (reason) => reader.cancel(reason),
  })
}

export function createChatFileDecryptor(options: ChatFileDecryptorOptions): ChatFileDecryptor {
  const fetchImpl = options.fetchImpl ?? ((url: string) => fetch(url))
  const files = reactive(new Map<string, string>())
  const thumbs = reactive(new Map<string, string>())
  const states = reactive(new Map<string, ChatFileState>())
  const thumbStates = reactive(new Map<string, ChatFileState>())
  const blobs = new Map<string, Blob>()
  /** Rośnie przy `dispose`: pobrania z poprzedniej generacji niczego już nie zapisują. */
  let generation = 0
  const keyOf = (msg: ChatMessage, meta: EncryptedFileMeta) => `${msg.id}:${meta.id}`

  /** Zwraca `objectURL` albo `null`, gdy w międzyczasie był `dispose`. */
  const fetchDecrypted = async (
    msg: ChatMessage,
    meta: EncryptedFileMeta,
    which: 'file' | 'thumb',
    gen: number,
  ): Promise<string | null> => {
    const id = which === 'thumb' ? meta.thumb?.id : meta.id
    const stored = id ? storedFileFor(msg.attachments, id) : undefined
    if (!stored) throw new Error('Brak pliku w wiadomości.')
    await options.beforeFetch?.()
    const res = await fetchImpl(options.fileUrl(msg, stored))
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const max = which === 'thumb' ? THUMB_MAX_BYTES : cipherBytes(meta.size)
    let source: Blob | ReadableStream<Uint8Array>
    if (res.body) source = capStream(res.body, max)
    else {
      source = await res.blob()
      if (source.size > max) throw tooBig()
    }
    const blob = await options.decrypt(source, meta, which)
    if (which === 'file' && blob.size !== meta.size) throw new Error('Rozmiar pliku niezgodny z kopertą.')
    if (gen !== generation) return null
    const url = URL.createObjectURL(blob)
    blobs.set(url, blob)
    return url
  }

  const load = (
    msg: ChatMessage,
    meta: EncryptedFileMeta,
    which: 'file' | 'thumb',
    stateMap: Map<string, ChatFileState>,
    urlMap: Map<string, string>,
  ): void => {
    const key = keyOf(msg, meta)
    const current = stateMap.get(key)
    if (current === 'loading' || current === 'ready') return
    const gen = generation
    stateMap.set(key, 'loading')
    void (async () => {
      try {
        const url = await fetchDecrypted(msg, meta, which, gen)
        if (url === null) return
        urlMap.set(key, url)
        stateMap.set(key, 'ready')
      } catch {
        if (gen !== generation) return
        stateMap.set(key, 'error')
        // Miniatura nie przyszła: małe zdjęcie pokażemy z pełnego pliku.
        if (which === 'thumb') autoFull(msg, meta)
      }
    })()
  }

  const request = (msg: ChatMessage, meta: EncryptedFileMeta): void => load(msg, meta, 'file', states, files)

  /** Poza bieżącym renderem: `url()` bywa wołane w `computed`, a start zmienia stan reaktywny. */
  const later = (fn: () => void): void => {
    const gen = generation
    queueMicrotask(() => {
      if (gen === generation) fn()
    })
  }

  const autoFull = (msg: ChatMessage, meta: EncryptedFileMeta): void => {
    const key = keyOf(msg, meta)
    if (states.has(key) || meta.size > AUTO_DECRYPT_MAX_BYTES) return
    // Zdjęcie z miniaturą pokazujemy z miniatury; pełny plik tylko na żądanie (dane komórkowe).
    const thumbFailed = thumbStates.get(key) === 'error'
    if (isPreviewImage(meta) && meta.thumb && !thumbFailed) return
    later(() => request(msg, meta))
  }

  return {
    url(msg, meta) {
      autoFull(msg, meta)
      return files.get(keyOf(msg, meta)) ?? ''
    },
    thumbUrl(msg, meta) {
      const key = keyOf(msg, meta)
      if (meta.thumb && !thumbStates.has(key)) later(() => load(msg, meta, 'thumb', thumbStates, thumbs))
      autoFull(msg, meta)
      return thumbs.get(key) ?? files.get(key) ?? ''
    },
    state: (msg, meta) => states.get(keyOf(msg, meta)) ?? 'idle',
    request,
    blobFor: (url) => blobs.get(url),
    dispose() {
      generation++
      for (const url of blobs.keys()) URL.revokeObjectURL(url)
      blobs.clear()
      files.clear()
      thumbs.clear()
      states.clear()
      thumbStates.clear()
    },
  }
}
