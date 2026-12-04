/**
 * Załączniki czatu E2E (ADR-0062) w UI: szyfrogram z `fileUrl` → odszyfrowanie → `objectURL`.
 *
 * - zdjęcia i pliki ≤ `AUTO_DECRYPT_MAX_BYTES` odszyfrowują się same przy pierwszym `url()`;
 *   większe czekają na `request()` (bez niespodziewanego pobierania 200 MB na telefonie);
 * - miniatura przed pełnym plikiem; `thumbUrl` dla kafelków;
 * - `decrypt` wstrzykiwany (aplikacje podają `decryptAttachment` z `@ordynariat/api-client`),
 *   więc `packages/ui` nie zależy od warstwy API;
 * - `dispose()` zwalnia wszystkie `objectURL`.
 */
import { reactive } from 'vue'
import { storedFileFor, type ChatMessage, type EncryptedFileMeta } from '@ordynariat/shared'

export const AUTO_DECRYPT_MAX_BYTES = 25 * 1024 * 1024

export type ChatFileState = 'idle' | 'loading' | 'ready' | 'error'

export interface ChatFileDecryptor {
  /** Pełny plik, gdy gotowy; inaczej `''`. Uruchamia odszyfrowanie małych plików. */
  url(msg: ChatMessage, meta: EncryptedFileMeta): string
  /** Miniatura (zdjęcia), gdy gotowa; inaczej pełny plik albo `''`. */
  thumbUrl(msg: ChatMessage, meta: EncryptedFileMeta): string
  state(msg: ChatMessage, meta: EncryptedFileMeta): ChatFileState
  request(msg: ChatMessage, meta: EncryptedFileMeta): void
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

export function createChatFileDecryptor(options: ChatFileDecryptorOptions): ChatFileDecryptor {
  const fetchImpl = options.fetchImpl ?? ((url: string) => fetch(url))
  const files = reactive(new Map<string, string>())
  const thumbs = reactive(new Map<string, string>())
  const states = reactive(new Map<string, ChatFileState>())
  const keyOf = (msg: ChatMessage, meta: EncryptedFileMeta) => `${msg.id}:${meta.id}`

  const fetchDecrypted = async (msg: ChatMessage, meta: EncryptedFileMeta, which: 'file' | 'thumb') => {
    const id = which === 'thumb' ? meta.thumb?.id : meta.id
    const stored = id ? storedFileFor(msg.attachments, id) : undefined
    if (!stored) throw new Error('Brak pliku w wiadomości.')
    await options.beforeFetch?.()
    const res = await fetchImpl(options.fileUrl(msg, stored))
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const blob = await options.decrypt(res.body ?? (await res.blob()), meta, which)
    return URL.createObjectURL(blob)
  }

  const request = (msg: ChatMessage, meta: EncryptedFileMeta): void => {
    const key = keyOf(msg, meta)
    const current = states.get(key)
    if (current === 'loading' || current === 'ready') return
    states.set(key, 'loading')
    void (async () => {
      try {
        if (meta.thumb && !thumbs.has(key)) thumbs.set(key, await fetchDecrypted(msg, meta, 'thumb'))
        files.set(key, await fetchDecrypted(msg, meta, 'file'))
        states.set(key, 'ready')
      } catch {
        states.set(key, 'error')
      }
    })()
  }

  const autoStart = (msg: ChatMessage, meta: EncryptedFileMeta): void => {
    const auto = meta.type.startsWith('image/') || meta.size <= AUTO_DECRYPT_MAX_BYTES
    // Poza bieżącym renderem: `url()` bywa wołane w `computed`, a start zmienia stan reaktywny.
    if (auto && !states.has(keyOf(msg, meta))) queueMicrotask(() => request(msg, meta))
  }

  return {
    url(msg, meta) {
      autoStart(msg, meta)
      return files.get(keyOf(msg, meta)) ?? ''
    },
    thumbUrl(msg, meta) {
      autoStart(msg, meta)
      const key = keyOf(msg, meta)
      return thumbs.get(key) ?? files.get(key) ?? ''
    },
    state: (msg, meta) => states.get(keyOf(msg, meta)) ?? 'idle',
    request,
    dispose() {
      for (const url of [...files.values(), ...thumbs.values()]) URL.revokeObjectURL(url)
      files.clear()
      thumbs.clear()
      states.clear()
    },
  }
}
