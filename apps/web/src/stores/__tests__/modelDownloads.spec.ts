import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TranslatorWorkerRequest, TranslatorWorkerResponse } from '@ordynariat/shared'
import type { WorkerLike } from '@/composables/useLocalTranslator'
import { useModelDownloadsStore } from '../modelDownloads'

/** Atrapa workera: zapisuje żądania, odpowiedzi wstrzykuje test. */
function fakeWorker() {
  const sent: TranslatorWorkerRequest[] = []
  const worker: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage: (msg: TranslatorWorkerRequest) => sent.push(msg),
    terminate: vi.fn(),
  }
  const reply = (msg: TranslatorWorkerResponse) =>
    worker.onmessage?.(new MessageEvent('message', { data: msg }))
  return { worker, sent, reply }
}

describe('useModelDownloadsStore', () => {
  let fake: ReturnType<typeof fakeWorker>
  let factory: ReturnType<typeof vi.fn<() => WorkerLike>>

  beforeEach(() => {
    setActivePinia(createPinia())
    fake = fakeWorker()
    factory = vi.fn<() => WorkerLike>(() => fake.worker)
    useModelDownloadsStore().setWorkerFactory(factory)
  })

  it('start wysyła żądanie pobrania i śledzi postęp poza widokiem', () => {
    const store = useModelDownloadsStore()
    store.start('live')
    expect(fake.sent).toEqual([{ type: 'download-live-models' }])
    fake.reply({
      type: 'download-progress',
      stage: 'stt',
      file: 'whisper',
      fileProgress: 50,
      overallProgress: 20,
    })
    expect(store.jobs.live).toMatchObject({
      state: 'downloading',
      progress: 20,
      stage: 'stt',
      file: 'whisper',
    })
    fake.reply({ type: 'live-models-ready' })
    expect(store.jobs.live.state).toBe('done')
    expect(store.activeKind).toBeNull()
  })

  it('worker powstaje raz i nie ginie po kolejnym pobraniu', () => {
    const store = useModelDownloadsStore()
    store.start('verifier')
    fake.reply({ type: 'verifier-ready' })
    store.start('translator')
    expect(factory).toHaveBeenCalledTimes(1)
    expect(fake.sent.at(-1)).toEqual({ type: 'download-models' })
  })

  it('zatrzymaj wysyła download-abort, a wznów ponawia to samo pobranie', () => {
    const store = useModelDownloadsStore()
    store.start('translator')
    store.pause()
    expect(fake.sent.at(-1)).toEqual({ type: 'download-abort' })
    fake.reply({ type: 'download-aborted' })
    expect(store.jobs.translator.state).toBe('paused')
    expect(store.activeKind).toBeNull()
    store.resume('translator')
    expect(fake.sent.at(-1)).toEqual({ type: 'download-models' })
    expect(store.jobs.translator.state).toBe('downloading')
  })

  it('przerwij w trakcie: abort, potem usunięcie plików i powrót do idle', () => {
    const store = useModelDownloadsStore()
    store.start('live')
    fake.reply({ type: 'download-progress', stage: 'stt', file: 'w', fileProgress: 1, overallProgress: 30 })
    store.cancel('live')
    expect(fake.sent.at(-1)).toEqual({ type: 'download-abort' })
    fake.reply({ type: 'download-aborted' })
    expect(fake.sent.at(-1)).toEqual({ type: 'download-discard', kind: 'live' })
    fake.reply({ type: 'download-discarded', kind: 'live' })
    expect(store.jobs.live).toMatchObject({ state: 'idle', progress: 0 })
  })

  it('przerwij po pauzie od razu usuwa pliki', () => {
    const store = useModelDownloadsStore()
    store.start('verifier')
    store.pause()
    fake.reply({ type: 'download-aborted' })
    store.cancel('verifier')
    expect(fake.sent.at(-1)).toEqual({ type: 'download-discard', kind: 'verifier' })
  })

  it('błąd sieci daje stan error z kodem offline, a wznów działa', () => {
    const store = useModelDownloadsStore()
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    store.start('translator')
    fake.reply({ type: 'error', code: 'RUNTIME_ERROR', message: 'Failed to fetch' })
    expect(store.jobs.translator).toMatchObject({ state: 'error', errorCode: 'offline' })
    store.resume('translator')
    expect(store.jobs.translator.state).toBe('downloading')
    vi.restoreAllMocks()
  })

  it('błąd mszy (live-error) też kończy pobieranie błędem', () => {
    const store = useModelDownloadsStore()
    store.start('live')
    fake.reply({ type: 'live-error', code: 'RUNTIME_ERROR', message: 'boom' })
    expect(store.jobs.live).toMatchObject({ state: 'error', errorCode: 'failed', error: 'boom' })
  })

  it('drugie pobieranie nie startuje, gdy trwa inne', () => {
    const store = useModelDownloadsStore()
    store.start('live')
    store.start('translator')
    expect(fake.sent).toEqual([{ type: 'download-live-models' }])
    expect(store.jobs.translator.state).toBe('idle')
  })

  it('Przerwij, gdy worker zdążył skończyć: pliki i tak są usuwane (review r1)', () => {
    const store = useModelDownloadsStore()
    store.start('verifier')
    store.cancel('verifier')
    fake.reply({ type: 'verifier-ready' })
    expect(fake.sent.at(-1)).toEqual({ type: 'download-discard', kind: 'verifier' })
  })

  it('niedoszłe przerwanie nie zamienia późniejszej pauzy w usunięcie (review r1)', () => {
    const store = useModelDownloadsStore()
    store.start('verifier')
    store.cancel('verifier')
    fake.reply({ type: 'verifier-ready' })
    fake.reply({ type: 'download-discarded', kind: 'verifier' })
    store.start('verifier')
    store.pause()
    fake.reply({ type: 'download-aborted' })
    expect(fake.sent.at(-1)).toEqual({ type: 'download-abort' })
    expect(store.jobs.verifier.state).toBe('paused')
  })

  it('Przerwij innego rodzaju w trakcie pobierania jest ignorowane (review r1)', () => {
    const store = useModelDownloadsStore()
    store.start('translator')
    store.pause()
    fake.reply({ type: 'download-aborted' })
    store.start('live')
    store.cancel('translator')
    expect(fake.sent.at(-1)).toEqual({ type: 'download-live-models' })
  })

  it('awaria workera po potwierdzonym Przerwij: nowy worker usuwa pliki, bez stanu błędu', () => {
    const second = fakeWorker()
    factory.mockReturnValueOnce(fake.worker).mockReturnValueOnce(second.worker)
    const store = useModelDownloadsStore()
    store.start('live')
    store.cancel('live')
    fake.worker.onerror?.(new ErrorEvent('error'))
    expect(second.sent).toEqual([{ type: 'download-discard', kind: 'live' }])
    expect(store.jobs.live.state).not.toBe('error')
    second.reply({ type: 'download-discarded', kind: 'live' })
    expect(store.jobs.live.state).toBe('idle')
  })

  it('wznów verifier zachowuje model z asystenta, ale nowy start bez modelu wraca do domyślnego', () => {
    const store = useModelDownloadsStore()
    store.start('verifier', 'medium')
    expect(fake.sent.at(-1)).toEqual({ type: 'download-verifier', model: 'medium' })
    store.pause()
    fake.reply({ type: 'download-aborted' })
    store.resume('verifier')
    expect(fake.sent.at(-1)).toEqual({ type: 'download-verifier', model: 'medium' })
    fake.reply({ type: 'verifier-ready' })

    // Późniejsze pobranie z Tłumacza (bez argumentu `model`) nie może dziedziczyć `'medium'`.
    store.start('verifier')
    expect(fake.sent.at(-1)).toEqual({ type: 'download-verifier' })
  })
})
