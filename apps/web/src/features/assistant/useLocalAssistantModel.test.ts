import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useModelDownloadsStore } from '@/stores/modelDownloads'
import { effectScope } from 'vue'
import type {
  AssistantLocalModelKey,
  TranslatorWorkerRequest,
  TranslatorWorkerResponse,
} from '@ordynariat/shared'
import type { WorkerLike } from '@/composables/useLocalTranslator'
import { ASSISTANT_IDLE_MS, useLocalAssistantModel } from './useLocalAssistantModel'

function fakeWorker() {
  const sent: TranslatorWorkerRequest[] = []
  const worker: WorkerLike & { terminated: boolean } = {
    terminated: false,
    postMessage: (m) => void sent.push(m),
    terminate() {
      this.terminated = true
    },
    onmessage: null,
    onerror: null,
  }
  const emit = (data: TranslatorWorkerResponse) =>
    worker.onmessage?.({ data } as MessageEvent<TranslatorWorkerResponse>)
  return { worker, sent, emit }
}

const setup = (choice?: () => AssistantLocalModelKey) => {
  // Pobieranie idzie przez store z osobnym workerem (ADR-0073).
  setActivePinia(createPinia())
  const downloads = fakeWorker()
  useModelDownloadsStore().setWorkerFactory(() => downloads.worker)
  const workers: ReturnType<typeof fakeWorker>[] = []
  const scope = effectScope()
  const model = scope.run(() =>
    useLocalAssistantModel({
      model: choice,
      workerFactory: () => {
        const w = fakeWorker()
        workers.push(w)
        return w.worker
      },
    }),
  )!
  return { model, workers, scope, downloads }
}

describe('model lokalny asystenta (ADR-0064 pkt 2 i 6)', () => {
  afterEach(() => vi.useRealTimers())

  it('worker powstaje dopiero przy sprawdzeniu; brak wag w cache = do pobrania', () => {
    const { model, workers } = setup()
    expect(workers).toHaveLength(0)
    model.check()
    expect(workers[0]?.sent).toEqual([{ type: 'check-cache', model: 'standard' }])
    workers[0]?.emit({
      type: 'cache-status',
      ocrCached: false,
      mtCached: false,
      ready: false,
      verifierCached: false,
    })
    expect(model.status.value).toBe('missing')
  })

  it('pobranie pokazuje postęp i kończy się gotowością', () => {
    const { model, downloads: w } = setup()
    model.download()
    expect(w.sent).toEqual([{ type: 'download-verifier', model: 'standard' }])
    expect(model.status.value).toBe('downloading')
    w.emit({
      type: 'download-progress',
      stage: 'verifier',
      file: 'model.onnx',
      fileProgress: 50,
      overallProgress: 40,
    })
    expect(model.progress.value).toBe(40)
    w.emit({ type: 'verifier-ready' })
    expect(model.status.value).toBe('ready')
  })

  it('błąd pobrania daje komunikat i stan błędu', () => {
    const { model, downloads } = setup()
    model.download()
    downloads.emit({ type: 'error', message: 'Brak sieci.' })
    expect(model.status.value).toBe('error')
    expect(model.error.value).toBe('Brak sieci.')
  })

  it('po 5 minutach bez rozmowy worker jest zwalniany, nowa rozmowa tworzy go od nowa', async () => {
    vi.useFakeTimers()
    const { model, workers } = setup()
    const first = await model.provider.chat({ model: 'local', messages: [{ role: 'user', content: 'x' }] })
    const w1 = workers[0]!
    const req = w1.sent.find((m) => m.type === 'assistant-chat')
    w1.emit({ type: 'assistant-done', id: req?.type === 'assistant-chat' ? req.id : '' })
    await first.response
    vi.advanceTimersByTime(ASSISTANT_IDLE_MS - 1)
    expect(w1.worker.terminated).toBe(false)
    vi.advanceTimersByTime(1)
    expect(w1.worker.terminated).toBe(true)
    await model.provider.chat({ model: 'local', messages: [{ role: 'user', content: 'y' }] })
    expect(workers).toHaveLength(2)
  })

  it('w trakcie odpowiedzi worker nie jest zwalniany', async () => {
    vi.useFakeTimers()
    const { model, workers } = setup()
    await model.provider.chat({ model: 'local', messages: [{ role: 'user', content: 'x' }] })
    vi.advanceTimersByTime(ASSISTANT_IDLE_MS * 2)
    expect(workers[0]!.worker.terminated).toBe(false)
  })

  it('opuszczenie widoku zwalnia worker (jeden duży model w pamięci)', () => {
    const { model, workers, scope } = setup()
    model.check()
    scope.stop()
    expect(workers[0]!.worker.terminated).toBe(true)
  })

  it.each(['release', 'crash'] as const)(
    'zwolnienie lub awaria workera kończy trwającą odpowiedź błędem zamiast wiecznego czekania (%s)',
    async (how) => {
      const { model, workers } = setup()
      const { stream } = await model.provider.chat({
        model: 'local',
        messages: [{ role: 'user', content: 'x' }],
      })
      if (how === 'release') model.release()
      else workers[0]!.worker.onerror?.(new ErrorEvent('error'))
      const reader = stream.getReader()
      expect((await reader.read()).value?.type).toBe('error')
      expect((await reader.read()).done).toBe(true)
      expect(workers[0]!.worker.terminated).toBe(true)
    },
  )

  it('model zniknął z cache w trakcie rozmowy: wraca karta pobrania; nie działa na urządzeniu: stan błędu', async () => {
    const { model, workers } = setup()
    model.check()
    workers[0]!.emit({
      type: 'cache-status',
      ocrCached: false,
      mtCached: false,
      ready: false,
      verifierCached: true,
    })
    expect(model.status.value).toBe('ready')
    await model.provider.chat({ model: 'local', messages: [{ role: 'user', content: 'x' }] })
    const id = (workers[0]!.sent.find((m) => m.type === 'assistant-chat') as { id: string }).id
    workers[0]!.emit({ type: 'assistant-error', id, code: 'NOT_DOWNLOADED', message: 'brak' })
    expect(model.status.value).toBe('missing')

    model.check()
    workers[0]!.emit({
      type: 'cache-status',
      ocrCached: false,
      mtCached: false,
      ready: false,
      verifierCached: true,
    })
    await model.provider.chat({ model: 'local', messages: [{ role: 'user', content: 'y' }] })
    const id2 = (workers[0]!.sent.filter((m) => m.type === 'assistant-chat').at(-1) as { id: string }).id
    workers[0]!.emit({ type: 'assistant-error', id: id2, code: 'RUNTIME_FAILED', message: 'Nie działa tu.' })
    expect(model.status.value).toBe('error')
    expect(model.error.value).toBe('Nie działa tu.')
  })

  it('błąd przy sprawdzaniu cache nie zostawia wiecznego ładowania', () => {
    const { model, workers } = setup()
    model.check()
    workers[0]!.emit({ type: 'error', code: 'RUNTIME_ERROR', message: 'Brak dostępu do pamięci.' })
    expect(model.status.value).toBe('error')
    expect(model.error.value).toBe('Brak dostępu do pamięci.')
  })

  it('wybrany model idzie w sprawdzeniu, pobraniu i rozmowie (ADR-0082)', () => {
    let choice: AssistantLocalModelKey = 'medium'
    const { model, workers, downloads } = setup(() => choice)
    model.check()
    workers[0]!.emit({
      type: 'cache-status',
      ocrCached: false,
      mtCached: false,
      ready: false,
      verifierCached: false,
    })
    model.download()
    choice = 'small'
    model.check()
    expect(workers[0]!.sent.map((m) => ('model' in m ? m.model : null))).toEqual(['medium'])
    expect(downloads.sent).toEqual([{ type: 'download-verifier', model: 'medium' }])
    expect(model.status.value).toBe('downloading')
  })

  it('„Usuń model” kasuje pliki wybranego modelu i wraca karta pobrania', () => {
    const { model, workers } = setup(() => 'small')
    model.check()
    workers[0]!.emit({
      type: 'cache-status',
      ocrCached: false,
      mtCached: false,
      ready: false,
      verifierCached: true,
    })
    expect(model.status.value).toBe('ready')
    model.remove()
    expect(workers[0]!.sent.at(-1)).toEqual({ type: 'clear-verifier', model: 'small' })
    workers[0]!.emit({ type: 'verifier-cleared' })
    expect(model.status.value).toBe('missing')
  })

  it('śledzi fazy pracy modelu (loading, thinking, tool-call, responding) i czyści je po zakończeniu', async () => {
    const { model, workers } = setup()
    expect(model.phase.value).toBe('idle')
    await model.provider.chat({ model: 'local', messages: [{ role: 'user', content: 'x' }] })
    expect(model.phase.value).toBe('loading')
    const id = (workers[0]!.sent.find((m) => m.type === 'assistant-chat') as { id: string }).id

    workers[0]!.emit({ type: 'assistant-status', id, phase: 'thinking' })
    expect(model.phase.value).toBe('thinking')

    workers[0]!.emit({ type: 'assistant-status', id, phase: 'tool-call', toolName: 'web_search' })
    expect(model.phase.value).toBe('tool-call')
    expect(model.phaseToolName.value).toBe('web_search')

    workers[0]!.emit({ type: 'assistant-status', id, phase: 'responding' })
    expect(model.phase.value).toBe('responding')
    expect(model.phaseToolName.value).toBeNull()

    workers[0]!.emit({ type: 'assistant-done', id })
    expect(model.phase.value).toBe('idle')
  })

  it('wybiera wariant Duży+ i przy błędzie OOM_FALLBACK wywołuje bezpieczny powrót do domyślnego', async () => {
    const onOomFallback = vi.fn()
    setActivePinia(createPinia())
    const downloads = fakeWorker()
    useModelDownloadsStore().setWorkerFactory(() => downloads.worker)
    const workers: ReturnType<typeof fakeWorker>[] = []
    const scope = effectScope()
    const model = scope.run(() =>
      useLocalAssistantModel({
        model: () => 'largePlus',
        onOomFallback,
        workerFactory: () => {
          const w = fakeWorker()
          workers.push(w)
          return w.worker
        },
      }),
    )!

    model.download()
    expect(downloads.sent).toEqual([{ type: 'download-verifier', model: 'largePlus' }])
    await model.provider.chat({ model: 'local', messages: [{ role: 'user', content: 'Cześć' }] })
    const id = (workers[0]!.sent.find((m) => m.type === 'assistant-chat') as { id: string }).id
    workers[0]!.emit({
      type: 'assistant-error',
      id,
      code: 'OOM_FALLBACK',
      message: 'Brak pamięci lub wsparcia WebGPU.',
    })
    expect(model.oomFallbackNotice.value).toBe(true)
    expect(onOomFallback).toHaveBeenCalledTimes(1)
  })
})
