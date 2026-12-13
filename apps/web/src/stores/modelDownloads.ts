/**
 * Pobieranie modeli offline w tle (ADR-0073).
 *
 * Store jest właścicielem jednego workera pobierania, więc zmiana widoku nie przerywa
 * pobierania, a postęp widać po powrocie na dowolny ekran modelu. Naraz trwa jedno pobranie.
 */
import { defineStore } from 'pinia'
import { reactive, ref } from 'vue'
import {
  ASSISTANT_LOCAL_MODELS,
  type AssistantLocalModelKey,
  type LocalMtModelKey,
  type LocalOcrModelKey,
  type ModelDownloadKind,
  type TranslatorWorkerRequest,
  type TranslatorWorkerResponse,
} from '@ordynariat/shared'
import type { WorkerLike } from '@/composables/useLocalTranslator'

/** Etap z komunikatu `download-progress` workera. */
export type ModelDownloadStage = Extract<TranslatorWorkerResponse, { type: 'download-progress' }>['stage']

export type ModelDownloadState = 'idle' | 'downloading' | 'paused' | 'error' | 'done'

export interface ModelDownloadJob {
  state: ModelDownloadState
  progress: number
  stage: ModelDownloadStage | null
  file: string
  /** `offline`: brak sieci; `failed`: inny błąd. Pobrane pliki zostają w obu przypadkach. */
  errorCode: 'offline' | 'failed' | null
  error: string
  downloadedAt: string | null
}

const START_REQUEST: Record<ModelDownloadKind, TranslatorWorkerRequest> = {
  translator: { type: 'download-models' },
  verifier: { type: 'download-verifier' },
  live: { type: 'download-live-models' },
}

const READY_MESSAGE: Record<ModelDownloadKind, TranslatorWorkerResponse['type']> = {
  translator: 'models-ready',
  verifier: 'verifier-ready',
  live: 'live-models-ready',
}

const emptyJob = (): ModelDownloadJob => ({
  state: 'idle',
  progress: 0,
  stage: null,
  file: '',
  errorCode: null,
  error: '',
  downloadedAt: null,
})

const createDefaultWorker = (): WorkerLike =>
  new Worker(new URL('../features/translator/localTranslator.worker.ts', import.meta.url), {
    type: 'module',
  })

export const useModelDownloadsStore = defineStore('modelDownloads', () => {
  const jobs = reactive<Record<ModelDownloadKind, ModelDownloadJob>>({
    translator: emptyJob(),
    verifier: emptyJob(),
    live: emptyJob(),
  })
  const activeKind = ref<ModelDownloadKind | null>(null)
  let factory: () => WorkerLike = createDefaultWorker
  let worker: WorkerLike | null = null
  /** Model asystenta ostatniego pobierania (ADR-0082); „Wznów” pobiera ten sam. */
  let verifierModel: AssistantLocalModelKey | undefined
  /** Rodzaj, którego pliki usuwamy po potwierdzeniu `download-aborted`. */
  let discardAfterAbort: ModelDownloadKind | null = null
  let lastLiveSttModelId: string | undefined
  let lastTranslatorSelection: { ocrModel?: LocalOcrModelKey; mtModel?: LocalMtModelKey } = {}

  const fail = (kind: ModelDownloadKind, message: string): void => {
    // `state` na końcu: obserwatorzy (flush sync) widzą już komunikat błędu.
    Object.assign(jobs[kind], {
      errorCode: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'failed',
      error: message,
      state: 'error',
    })
    activeKind.value = null
  }

  const onMessage = (msg: TranslatorWorkerResponse): void => {
    if (msg.type === 'download-discarded') {
      Object.assign(jobs[msg.kind], emptyJob())
      return
    }
    const kind = activeKind.value
    if (!kind) return
    const job = jobs[kind]
    if (msg.type === 'download-progress') {
      Object.assign(job, { progress: msg.overallProgress, stage: msg.stage, file: msg.file })
    } else if (msg.type === READY_MESSAGE[kind]) {
      if (msg.type === 'models-ready') job.downloadedAt = msg.downloadedAt
      Object.assign(job, { progress: 100, file: '', state: 'done' })
      settle(kind)
    } else if (msg.type === 'download-aborted') {
      job.state = 'paused'
      settle(kind)
    } else if (msg.type === 'error' || msg.type === 'live-error') {
      fail(kind, msg.message)
      settle(kind)
    }
  }

  /**
   * Koniec pobierania w dowolny sposób. Potwierdzone „Przerwij” usuwa pliki nawet wtedy,
   * gdy worker zdążył skończyć przed abortem; flaga nie przeżywa tego pobierania.
   */
  const settle = (kind: ModelDownloadKind): void => {
    activeKind.value = null
    const discard = discardAfterAbort === kind
    discardAfterAbort = null
    if (discard) send({ type: 'download-discard', kind })
  }

  const send = (msg: TranslatorWorkerRequest): void => {
    if (!worker) {
      worker = factory()
      worker.onmessage = (event) => onMessage(event.data)
      worker.onerror = () => {
        const kind = activeKind.value
        const discard = kind !== null && discardAfterAbort === kind
        discardAfterAbort = null
        worker?.terminate()
        worker = null
        if (!kind) return
        if (!discard) {
          fail(kind, 'Błąd wątku pobierania.')
          return
        }
        // Użytkownik potwierdził „Przerwij”: nowy worker dokańcza usuwanie plików.
        jobs[kind].state = 'paused'
        activeKind.value = null
        send({ type: 'download-discard', kind })
      }
    }
    worker.postMessage(msg)
  }

  /**
   * Rozpoczyna pobieranie; nic nie robi, gdy trwa inne (jedno łącze, jeden worker).
   * `modelOrOptions` wybiera model asystenta (`verifier`), rozmiar Whispera (`live`) albo parę OCR/MT (`translator`).
   */
  const start = (
    kind: ModelDownloadKind,
    modelOrOptions?:
      AssistantLocalModelKey | string | { ocrModel?: LocalOcrModelKey; mtModel?: LocalMtModelKey },
  ): void => {
    if (activeKind.value) return
    activeKind.value = kind
    discardAfterAbort = null
    if (kind === 'live' && typeof modelOrOptions === 'string') lastLiveSttModelId = modelOrOptions
    if (kind === 'translator' && modelOrOptions && typeof modelOrOptions === 'object') {
      lastTranslatorSelection = { ...modelOrOptions }
    }
    Object.assign(jobs[kind], { state: 'downloading', errorCode: null, error: '' })
    if (kind === 'verifier') {
      verifierModel =
        typeof modelOrOptions === 'string'
          ? ASSISTANT_LOCAL_MODELS.find((m) => m.key === modelOrOptions)?.key
          : undefined
      send(verifierModel ? { type: 'download-verifier', model: verifierModel } : START_REQUEST.verifier)
      return
    }
    if (kind === 'live' && (typeof modelOrOptions === 'string' || lastLiveSttModelId)) {
      send({
        type: 'download-live-models',
        sttModelId: (typeof modelOrOptions === 'string' ? modelOrOptions : undefined) || lastLiveSttModelId,
      })
      return
    }
    if (kind === 'translator' && (lastTranslatorSelection.ocrModel || lastTranslatorSelection.mtModel)) {
      send({ type: 'download-models', ...lastTranslatorSelection })
      return
    }
    send(START_REQUEST[kind])
  }

  /** Zatrzymuje ruch sieciowy; kompletne pliki zostają w cache. */
  const pause = (): void => {
    if (activeKind.value) send({ type: 'download-abort' })
  }

  /** Kontynuuje: Transformers.js bierze kompletne pliki z cache, sieć tylko dla brakujących. */
  const resume = (kind: ModelDownloadKind): void =>
    start(kind, kind === 'verifier' ? verifierModel : undefined)

  /**
   * Anuluje i usuwa pliki tego rodzaju. Wywołuj po potwierdzeniu użytkownika.
   * Gdy trwa pobieranie innego rodzaju, nic nie robi: rodzaje dzielą pliki (m2m100).
   */
  const cancel = (kind: ModelDownloadKind): void => {
    if (activeKind.value && activeKind.value !== kind) return
    if (activeKind.value === kind) {
      discardAfterAbort = kind
      send({ type: 'download-abort' })
      return
    }
    send({ type: 'download-discard', kind })
  }

  /** Podmiana workera w testach. */
  const setWorkerFactory = (next: () => WorkerLike): void => {
    factory = next
  }

  return { jobs, activeKind, start, pause, resume, cancel, setWorkerFactory }
})
