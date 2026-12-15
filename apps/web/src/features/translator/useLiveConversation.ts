import { getCurrentScope, onScopeDispose, ref } from 'vue'
import { getActivePinia } from 'pinia'
import {
  CLOUDFLARE_CONSENT_VERSION,
  CLOUDFLARE_TRANSCRIPTION_CONSENT_KEY,
  LIVE_SAMPLE_RATE,
  encodePcm16WavBytes,
  type CloudflareTranscribeResponse,
  type Result,
  type TranslatorLangCode,
} from '@ordynariat/shared'
import type { CloudflareAiRepository } from '@ordynariat/api-client'
import { sessionClient, useSessionStore } from '@/stores/session'

export type ConversationSpeaker = 'pl' | 'other'
export type ConversationStatus = 'idle' | 'recording' | 'processing' | 'error' | 'offline'
export type ConversationErrorCode =
  | 'CONSENT'
  | 'AUTH'
  | 'OFFLINE'
  | 'MIC_DENIED'
  | 'MIC_UNAVAILABLE'
  | 'LIMIT'
  | 'UNAVAILABLE'
  | 'DISABLED'
  | 'EMPTY'
  | 'FAILED'

export interface ConversationUtterance {
  id: number
  speaker: ConversationSpeaker
  sourceLang: TranslatorLangCode
  targetLang: TranslatorLangCode
  sourceText: string
  translatedText: string
  durationMs: number
}

export interface ConversationRecording {
  stop(): Promise<Blob>
  cancel(): void
}

export interface UseLiveConversationOptions {
  cloudflareClient?: Pick<CloudflareAiRepository, 'transcribe'>
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
  isAuthenticated?: () => boolean
  isOnline?: () => boolean
  now?: () => number
  createRecorder?: () => Promise<ConversationRecording>
}

/** Dekoduje nagranie MediaRecorder (webm/opus lub mp4) do próbek mono 16 kHz. */
async function decodeRecordingSamples(recording: Blob): Promise<Float32Array> {
  const context = new AudioContext()
  try {
    const buffer = await context.decodeAudioData(await recording.arrayBuffer())
    if (buffer.length === 0) return new Float32Array(0)
    const mono = new Float32Array(buffer.length)
    for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
      const data = buffer.getChannelData(channel)
      for (let i = 0; i < buffer.length; i += 1)
        mono[i] = (mono[i] ?? 0) + (data[i] ?? 0) / buffer.numberOfChannels
    }
    if (buffer.sampleRate === LIVE_SAMPLE_RATE) return mono
    const ratio = buffer.sampleRate / LIVE_SAMPLE_RATE
    const length = Math.max(1, Math.round(buffer.length / ratio))
    const resampled = new Float32Array(length)
    for (let i = 0; i < length; i += 1) {
      const pos = i * ratio
      const i0 = Math.min(buffer.length - 1, Math.floor(pos))
      const i1 = Math.min(buffer.length - 1, i0 + 1)
      const frac = pos - i0
      resampled[i] = (mono[i0] ?? 0) * (1 - frac) + (mono[i1] ?? 0) * frac
    }
    return resampled
  } finally {
    await context.close().catch(() => undefined)
  }
}

/** Zamienia nagranie przeglądarki na WAV kodowany tą samą ścieżką co tryb Msza (`/transcribe`). */
export async function recordingToWavBlob(recording: Blob): Promise<Blob> {
  const samples = await decodeRecordingSamples(recording)
  return new Blob([encodePcm16WavBytes(samples, LIVE_SAMPLE_RATE)], { type: 'audio/wav' })
}

/** Wspólne nagrywanie jednego fragmentu wypowiedzi (MediaRecorder) — dźwięk żyje tylko w pamięci. */
async function createMediaRecorder(): Promise<ConversationRecording> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw Object.assign(new Error('MIC_UNAVAILABLE'), { name: 'MIC_UNAVAILABLE' })
  }
  if (typeof MediaRecorder === 'undefined') {
    throw Object.assign(new Error('MIC_UNAVAILABLE'), { name: 'MIC_UNAVAILABLE' })
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    video: false,
  })
  const release = (): void => {
    for (const track of stream.getTracks()) track.stop()
  }
  let recorder: MediaRecorder
  try {
    recorder = new MediaRecorder(stream)
  } catch (error) {
    release()
    throw error
  }
  const chunks: Blob[] = []
  let cancelled = false
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) chunks.push(event.data)
  }
  try {
    recorder.start()
  } catch (error) {
    release()
    throw error
  }
  return {
    stop(): Promise<Blob> {
      return new Promise((resolve, reject) => {
        recorder.onerror = () => {
          release()
          reject(new Error('RECORDING_FAILED'))
        }
        recorder.onstop = () => {
          release()
          if (cancelled) reject(new Error('RECORDING_CANCELLED'))
          else {
            const type = recorder.mimeType || chunks[0]?.type || 'audio/webm'
            recordingToWavBlob(new Blob(chunks, { type })).then(resolve, reject)
          }
        }
        if (recorder.state === 'inactive') {
          recorder.onstop?.(new Event('stop'))
          return
        }
        recorder.stop()
      })
    },
    cancel(): void {
      cancelled = true
      recorder.ondataavailable = null
      if (recorder.state !== 'inactive') {
        recorder.onstop = () => release()
        recorder.stop()
      } else {
        release()
      }
    },
  }
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  if (bytes.length === 0) return ''
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

interface QueuedUtterance {
  id: number
  speaker: ConversationSpeaker
  sourceLang: TranslatorLangCode
  targetLang: TranslatorLangCode
  audioBase64: string
  durationMs: number
}

interface ActiveRecording {
  recorder: ConversationRecording
  speaker: ConversationSpeaker
  startedAt: number
}

/**
 * Tryb rozmowy na żywo (ADR-0099): MediaRecorder nagrywa fragment wypowiedzi,
 * a istniejąca trasa Cloudflare `/transcribe` zwraca transkrypcję i tłumaczenie.
 * Nagranie nie jest nigdzie zapisywane trwale; kolejka wysyła wypowiedzi po kolei.
 */
export function useLiveConversation(options: UseLiveConversationOptions = {}) {
  const storage =
    options.storage !== undefined
      ? options.storage
      : typeof globalThis.localStorage !== 'undefined'
        ? globalThis.localStorage
        : null
  const session = getActivePinia() ? useSessionStore() : null
  const now = options.now ?? (() => Date.now())
  const createRecorder = options.createRecorder ?? createMediaRecorder

  const checkOnline = (): boolean =>
    options.isOnline
      ? options.isOnline()
      : typeof navigator === 'undefined'
        ? true
        : navigator.onLine !== false
  const checkAuth = (): boolean =>
    options.isAuthenticated ? options.isAuthenticated() : Boolean(session?.isAuthenticated)

  let cfRepoPromise: Promise<Pick<CloudflareAiRepository, 'transcribe'>> | null = null
  const getClient = (): Promise<Pick<CloudflareAiRepository, 'transcribe'>> => {
    if (options.cloudflareClient) return Promise.resolve(options.cloudflareClient)
    cfRepoPromise ??= import('@ordynariat/api-client').then(
      (m) => new m.CloudflareAiRepository(sessionClient),
    )
    return cfRepoPromise
  }

  const status = ref<ConversationStatus>(checkOnline() ? 'idle' : 'offline')
  const errorCode = ref<ConversationErrorCode | null>(checkOnline() ? null : 'OFFLINE')
  const utterances = ref<ConversationUtterance[]>([])
  const recordingSpeaker = ref<ConversationSpeaker | null>(null)
  const otherLang = ref<TranslatorLangCode>('fr')
  const consent = ref(storage?.getItem(CLOUDFLARE_TRANSCRIPTION_CONSENT_KEY) === CLOUDFLARE_CONSENT_VERSION)

  let activeRecording: ActiveRecording | null = null
  let starting = false
  let queue: QueuedUtterance[] = []
  let processing = false
  let abortController: AbortController | null = null
  let nextId = 1
  let disposed = false

  const setOffline = (): void => {
    recordingSpeaker.value = null
    errorCode.value = 'OFFLINE'
    status.value = 'offline'
  }

  const fail = (code: ConversationErrorCode): void => {
    recordingSpeaker.value = null
    errorCode.value = code
    status.value = code === 'OFFLINE' ? 'offline' : 'error'
  }

  const handleApiError = (error: { status?: number; kind?: string }): void => {
    if (!checkOnline() || error.status === 0 || error.kind === 'network') fail('OFFLINE')
    else if (error.status === 401) fail('AUTH')
    else if (error.status === 403) fail('DISABLED')
    else if (error.status === 429) fail('LIMIT')
    else if (error.status === 503 || error.status === undefined) fail('UNAVAILABLE')
    else fail('FAILED')
  }

  const processQueue = async (): Promise<void> => {
    if (processing) return
    processing = true
    try {
      while (queue.length > 0) {
        if (disposed) return
        if (!checkOnline()) {
          queue = []
          setOffline()
          return
        }
        const item = queue.shift()
        if (!item) break
        abortController = new AbortController()
        let res: Result<CloudflareTranscribeResponse>
        try {
          const client = await getClient()
          res = await client.transcribe(
            {
              audioBase64: item.audioBase64,
              sourceLang: item.sourceLang,
              targetLang: item.targetLang,
            },
            abortController.signal,
          )
        } catch {
          queue = []
          if (!disposed) fail('FAILED')
          return
        }
        if (disposed) return
        if (!res.ok) {
          queue = []
          handleApiError(res.error)
          return
        }
        const sourceText = res.data.sourceText.trim()
        if (!sourceText) {
          queue = []
          fail('EMPTY')
          return
        }
        utterances.value = [
          ...utterances.value,
          {
            id: item.id,
            speaker: item.speaker,
            sourceLang: item.sourceLang,
            targetLang: item.targetLang,
            sourceText,
            translatedText: res.data.translatedText.trim() || sourceText,
            durationMs: item.durationMs,
          },
        ]
        errorCode.value = null
      }
      if (!disposed) status.value = 'idle'
    } finally {
      processing = false
      abortController = null
    }
  }

  const startRecording = async (speaker: ConversationSpeaker): Promise<void> => {
    if (status.value === 'recording' || status.value === 'processing' || starting) return
    if (!checkAuth()) {
      fail('AUTH')
      return
    }
    if (!checkOnline()) {
      setOffline()
      return
    }
    if (!consent.value) {
      fail('CONSENT')
      return
    }
    starting = true
    errorCode.value = null
    const startedAt = now()
    let recorder: ConversationRecording
    try {
      recorder = await createRecorder()
    } catch (error) {
      const name = error instanceof Error ? error.name : ''
      fail(name === 'NotAllowedError' ? 'MIC_DENIED' : 'MIC_UNAVAILABLE')
      return
    } finally {
      starting = false
    }
    if (disposed) {
      recorder.cancel()
      return
    }
    if (!checkOnline()) {
      recorder.cancel()
      setOffline()
      return
    }
    activeRecording = { recorder, speaker, startedAt }
    recordingSpeaker.value = speaker
    status.value = 'recording'
  }

  const stopRecording = async (): Promise<void> => {
    const active = activeRecording
    if (status.value !== 'recording' || !active) return
    activeRecording = null
    const durationMs = Math.max(0, now() - active.startedAt)
    recordingSpeaker.value = null
    status.value = 'processing'
    let blob: Blob
    try {
      blob = await active.recorder.stop()
    } catch {
      if (!disposed) fail('FAILED')
      return
    }
    if (disposed) return
    if (!checkOnline()) {
      setOffline()
      return
    }
    const audioBase64 = await blobToBase64(blob).catch(() => '')
    if (disposed) return
    if (!audioBase64) {
      fail('EMPTY')
      return
    }
    const sourceLang: TranslatorLangCode = active.speaker === 'pl' ? 'pl' : otherLang.value
    const targetLang: TranslatorLangCode = active.speaker === 'pl' ? otherLang.value : 'pl'
    queue.push({
      id: nextId++,
      speaker: active.speaker,
      sourceLang,
      targetLang,
      audioBase64,
      durationMs,
    })
    void processQueue()
  }

  const acceptConsent = (): void => {
    consent.value = true
    storage?.setItem(CLOUDFLARE_TRANSCRIPTION_CONSENT_KEY, CLOUDFLARE_CONSENT_VERSION)
    if (errorCode.value === 'CONSENT') {
      errorCode.value = null
      status.value = 'idle'
    }
  }

  const revokeConsent = (): void => {
    consent.value = false
    storage?.removeItem(CLOUDFLARE_TRANSCRIPTION_CONSENT_KEY)
  }

  const clear = (): void => {
    utterances.value = []
    if (status.value === 'error') {
      errorCode.value = null
      status.value = 'idle'
    }
  }

  const handleOnlineChange = (): void => {
    if (!checkOnline()) {
      if (status.value === 'idle') setOffline()
      return
    }
    if (status.value === 'offline') {
      errorCode.value = null
      status.value = 'idle'
    }
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnlineChange)
    window.addEventListener('offline', handleOnlineChange)
  }

  const dispose = (): void => {
    disposed = true
    queue = []
    abortController?.abort()
    abortController = null
    const active = activeRecording
    activeRecording = null
    recordingSpeaker.value = null
    active?.recorder.cancel()
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleOnlineChange)
      window.removeEventListener('offline', handleOnlineChange)
    }
  }

  if (getCurrentScope()) onScopeDispose(dispose)

  return {
    status,
    errorCode,
    utterances,
    recordingSpeaker,
    otherLang,
    consent,
    startRecording,
    stopRecording,
    acceptConsent,
    revokeConsent,
    clear,
    dispose,
  }
}
