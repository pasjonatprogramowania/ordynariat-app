import { onScopeDispose, ref, watch } from 'vue'
import {
  DEFAULT_ASSISTANT_LOCAL_MODEL,
  type AssistantLocalModelKey,
  type AssistantPhase,
  type TranslatorWorkerRequest,
  type TranslatorWorkerResponse,
} from '@ordynariat/shared'
import type { WorkerLike } from '@/composables/useLocalTranslator'
import { createLocalProvider, type AssistantPort } from './localProvider'
import { useModelDownloadsStore } from '@/stores/modelDownloads'

/** Po tylu ms bez rozmowy model jest zwalniany z pamięci (ADR-0064 pkt 2). */
export const ASSISTANT_IDLE_MS = 5 * 60_000

export type LocalModelStatus = 'unknown' | 'checking' | 'missing' | 'downloading' | 'ready' | 'error'

const createDefaultWorker = (): WorkerLike =>
  new Worker(new URL('../translator/localTranslator.worker.ts', import.meta.url), { type: 'module' })

/**
 * Model lokalny asystenta na wspólnym workerze tłumacza (ten sam Qwen3 i cache co weryfikator).
 * Worker powstaje przy pierwszej akcji, znika po bezczynności i przy opuszczeniu widoku.
 */
export function useLocalAssistantModel(
  options: {
    workerFactory?: () => WorkerLike
    /** Wybrany model w telefonie (ADR-0083); domyślnie Mały+. */
    model?: () => AssistantLocalModelKey
    onOomFallback?: () => void
  } = {},
) {
  const factory = options.workerFactory ?? createDefaultWorker
  const model = options.model ?? (() => DEFAULT_ASSISTANT_LOCAL_MODEL)
  const status = ref<LocalModelStatus>('unknown')
  const phase = ref<AssistantPhase>('idle')
  const phaseToolName = ref<string | null>(null)
  const progress = ref(0)
  const error = ref('')
  const oomFallbackNotice = ref(false)

  let worker: WorkerLike | null = null
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  const running = new Set<string>()
  const listeners = new Set<(msg: TranslatorWorkerResponse) => void>()

  // Odpowiedzi w toku kończą się błędem, inaczej rozmowa czekałaby na worker, którego już nie ma.
  const release = (message = 'Model w telefonie został zatrzymany.'): void => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = null
    phase.value = 'idle'
    phaseToolName.value = null
    worker?.terminate()
    worker = null
    const pending = [...running]
    running.clear()
    for (const id of pending) {
      const msg: TranslatorWorkerResponse = { type: 'assistant-error', id, code: 'RUNTIME_ERROR', message }
      listeners.forEach((fn) => fn(msg))
    }
  }
  const scheduleRelease = (): void => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = running.size ? null : setTimeout(release, ASSISTANT_IDLE_MS)
  }

  const onMessage = (msg: TranslatorWorkerResponse): void => {
    if (msg.type === 'cache-status') status.value = msg.verifierCached ? 'ready' : 'missing'
    else if (msg.type === 'verifier-cleared') status.value = 'missing'
    else if (msg.type === 'error' && status.value === 'checking') {
      status.value = 'error'
      error.value = msg.message
    } else if (msg.type === 'assistant-status') {
      phase.value = msg.phase
      phaseToolName.value = msg.toolName ?? null
    } else if (msg.type === 'assistant-done' || msg.type === 'assistant-error') {
      running.delete(msg.id)
      if (!running.size) {
        phase.value = 'idle'
        phaseToolName.value = null
      }
      scheduleRelease()
      // Wagi zniknęły z cache albo model nie wstaje: wraca karta z pobraniem / komunikatem.
      if (msg.type === 'assistant-error' && msg.code === 'NOT_DOWNLOADED') status.value = 'missing'
      if (msg.type === 'assistant-error' && msg.code === 'OOM_FALLBACK') {
        oomFallbackNotice.value = true
        options.onOomFallback?.()
      }
      if (msg.type === 'assistant-error' && msg.code === 'RUNTIME_FAILED') {
        status.value = 'error'
        error.value = msg.message
      }
    }
    listeners.forEach((fn) => fn(msg))
  }

  const send = (msg: TranslatorWorkerRequest): void => {
    if (!worker) {
      worker = factory()
      worker.onmessage = (event) => onMessage(event.data)
      worker.onerror = () => {
        status.value = 'error'
        error.value = 'Błąd lokalnego modelu.'
        release(error.value)
      }
    }
    if (msg.type === 'assistant-chat') {
      running.add(msg.id)
      phase.value = 'loading'
      phaseToolName.value = null
      scheduleRelease()
    }
    // Każde żądanie dotyczące modelu niesie wybrany model (ADR-0082).
    const withModel =
      msg.type === 'assistant-chat' || msg.type === 'check-cache' || msg.type === 'clear-verifier'
        ? { ...msg, model: model() }
        : msg
    worker.postMessage(withModel)
  }

  const port: AssistantPort = {
    post: send,
    listen: (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }

  const check = (): void => {
    // Odpowiedź „brak w cache” przykryłaby postęp trwającego pobierania.
    if (status.value === 'downloading') return
    status.value = 'checking'
    send({ type: 'check-cache' })
  }
  // Pobieranie żyje w store (ADR-0073); tu tylko odzwierciedlamy przejścia jego stanu.
  const downloads = useModelDownloadsStore()
  const download = (): void => {
    error.value = ''
    downloads.start('verifier', model())
  }
  /** Usuwa z urządzenia pliki wybranego modelu; pozostałe modele zostają. */
  const remove = (): void => {
    if (status.value === 'downloading') return
    send({ type: 'clear-verifier' })
  }
  watch(
    () => ({ ...downloads.jobs.verifier }),
    (job, prev) => {
      if (job.state === 'downloading') {
        status.value = 'downloading'
        progress.value = job.progress
        return
      }
      if (!prev || prev.state === job.state) return
      if (job.state === 'done') status.value = 'ready'
      else if (job.state === 'error') {
        status.value = 'error'
        error.value = job.error
      } else status.value = 'missing'
    },
    { immediate: true, flush: 'sync' },
  )

  onScopeDispose(() => release())

  return {
    status,
    phase,
    phaseToolName,
    progress,
    error,
    oomFallbackNotice,
    check,
    download,
    remove,
    release: () => release(),
    provider: createLocalProvider(port),
  }
}
