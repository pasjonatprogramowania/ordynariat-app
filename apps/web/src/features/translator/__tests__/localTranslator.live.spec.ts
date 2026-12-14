/**
 * Sesja mszy w workerze: stop w trakcie ładowania modeli i wyniki starej sesji.
 *
 * `self` jest zaślepką (workerScope = self), a Transformers.js i LiteParse są
 * zamockowane — test nie dotyka sieci, WASM ani Cache Storage.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TranslatorWorkerRequest, TranslatorWorkerResponse } from '@ordynariat/shared'

interface PipelineCall {
  task: string
  model: string
  resolve(value: unknown): void
  reject(error: unknown): void
}

const pipelineCalls: PipelineCall[] = []

vi.mock('@huggingface/transformers', () => ({
  env: { allowLocalModels: false, allowRemoteModels: true, useBrowserCache: true, backends: {} },
  pipeline: (task: string, model = '') =>
    new Promise((resolve, reject) => {
      pipelineCalls.push({ task, model, resolve, reject })
    }),
  InterruptableStoppingCriteria: class {},
  TextStreamer: class {},
}))

vi.mock('@llamaindex/liteparse-wasm', () => ({
  default: async () => undefined,
  LiteParse: { withOcriaNano: () => ({ parse: async () => ({}), free: () => undefined }) },
  OcriaNano: class {},
}))

interface FakeWorkerScope {
  location: { href: string }
  crossOriginIsolated: boolean
  navigator: Record<string, unknown>
  onmessage: ((event: MessageEvent<TranslatorWorkerRequest>) => Promise<void>) | null
  postMessage(message: TranslatorWorkerResponse): void
}

const posted: TranslatorWorkerResponse[] = []

const scope: FakeWorkerScope = {
  location: { href: 'https://app.test/localTranslator.worker.js' },
  crossOriginIsolated: false,
  navigator: {},
  onmessage: null,
  postMessage: (message) => {
    posted.push(message)
  },
}

/** Klucze cache: komplet plików q8, którego wymaga `liveModelCacheStatus` dla Whispera i m2m100. */
const cachedUrls = [
  'https://huggingface.co/onnx-community/whisper-base/onnx/encoder_model_quantized.onnx',
  'https://huggingface.co/onnx-community/whisper-base/onnx/decoder_model_merged_quantized.onnx',
  'https://huggingface.co/onnx-community/whisper-base/config.json',
  'https://huggingface.co/onnx-community/whisper-base/preprocessor_config.json',
  'https://huggingface.co/onnx-community/whisper-base/tokenizer.json',
  'https://huggingface.co/onnx-community/whisper-base/tokenizer_config.json',
  'https://huggingface.co/Xenova/m2m100_418M/onnx/encoder_model_quantized.onnx',
  'https://huggingface.co/Xenova/m2m100_418M/onnx/decoder_model_merged_quantized.onnx',
  'https://huggingface.co/Xenova/m2m100_418M/config.json',
  'https://huggingface.co/Xenova/m2m100_418M/tokenizer.json',
  'https://huggingface.co/Xenova/m2m100_418M/tokenizer_config.json',
]

const asrDispose = vi.fn(async () => undefined)
const translatorDispose = vi.fn(async () => undefined)

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

const send = async (request: TranslatorWorkerRequest): Promise<void> => {
  if (!scope.onmessage) throw new Error('worker nie podpiął onmessage')
  await scope.onmessage(new MessageEvent('message', { data: request }))
}

const resolvePending = (value: unknown): void => {
  for (const call of pipelineCalls) call.resolve(value)
}

/** Segment mowy: 500 ms głośnego sygnału i 600 ms ciszy domyka segment w VAD. */
const speechFrame = new Float32Array(8000).fill(0.5)
const silenceFrame = new Float32Array(9600)

beforeEach(async () => {
  posted.length = 0
  pipelineCalls.length = 0
  asrDispose.mockClear()
  translatorDispose.mockClear()
  scope.onmessage = null
  vi.stubGlobal('self', scope)
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('', { status: 404 })),
  )
  vi.stubGlobal('caches', {
    open: async () => ({
      keys: async () => cachedUrls.map((url) => ({ url })),
      match: async () => undefined,
      put: async () => undefined,
    }),
  })
  // Świeży moduł na test: stan modułu (pipeline'y, sesja) nie może przeciekać.
  vi.resetModules()
  await import('../localTranslator.worker')
})

describe('localTranslator.worker: sesja mszy', () => {
  it('stop w trakcie ładowania zwalnia modele i nie zgłasza gotowości', async () => {
    const start = send({ type: 'live-start', sourceLang: 'fr', targetLang: 'pl' })
    await vi.waitFor(() => expect(pipelineCalls.length).toBe(1))

    await send({ type: 'live-stop' })
    expect(posted.map((message) => message.type)).toContain('live-stopped')

    // Modele doładowują się już po stopie — muszą zostać zwolnione, nie użyte.
    resolvePending({ dispose: asrDispose })
    await flush()
    resolvePending({ dispose: translatorDispose })
    await flush()
    await start

    expect(asrDispose).toHaveBeenCalledTimes(1)
    expect(posted.map((message) => message.type)).not.toContain('live-ready')
  })

  it('błąd inferencji po nowym starcie nie publikuje live-error', async () => {
    const asr = Object.assign(
      vi.fn(async () => [{ text: 'Zdrowaś Maryjo' }]),
      { dispose: asrDispose },
    )
    let rejectInference: (error: unknown) => void = () => undefined
    const inference = new Promise((_resolve, reject) => {
      rejectInference = reject
    })
    const translator = Object.assign(
      vi.fn(() => inference),
      { dispose: translatorDispose },
    )

    const start = send({ type: 'live-start', sourceLang: 'fr', targetLang: 'pl' })
    await vi.waitFor(() => expect(pipelineCalls.length).toBe(1))
    resolvePending(asr)
    await vi.waitFor(() => expect(pipelineCalls.length).toBe(2))
    resolvePending(translator)
    await start
    expect(posted.map((message) => message.type)).toContain('live-ready')

    await send({ type: 'live-audio', samples: speechFrame.buffer, sampleRate: 16000 })
    await send({ type: 'live-audio', samples: silenceFrame.buffer, sampleRate: 16000 })
    await vi.waitFor(() => expect(translator).toHaveBeenCalledTimes(1))

    // Nowa sesja unieważnia trwające tłumaczenie poprzedniej.
    await send({ type: 'live-start', sourceLang: 'es', targetLang: 'pl' })
    rejectInference(new Error('runtime failed'))
    await flush()

    expect(posted.filter((message) => message.type === 'live-error')).toHaveLength(0)
  })

  it('nowa sesja przetwarza własny segment, gdy poprzednia inferencja jeszcze trwa', async () => {
    const asr = Object.assign(
      vi.fn(async () => [{ text: 'Zdrowaś Maryjo' }]),
      { dispose: asrDispose },
    )
    let translatorCalls = 0
    let resolveFirstTranslation: (value: unknown) => void = () => undefined
    const translator = Object.assign(
      vi.fn(() => {
        translatorCalls += 1
        if (translatorCalls === 1) {
          return new Promise((resolve) => {
            resolveFirstTranslation = resolve
          })
        }
        return Promise.resolve([{ translation_text: 'Zdrowaś Maryjo po polsku' }])
      }),
      { dispose: translatorDispose },
    )

    const start = send({ type: 'live-start', sourceLang: 'fr', targetLang: 'pl' })
    await vi.waitFor(() => expect(pipelineCalls.length).toBe(1))
    resolvePending(asr)
    await vi.waitFor(() => expect(pipelineCalls.length).toBe(2))
    resolvePending(translator)
    await start

    await send({ type: 'live-audio', samples: speechFrame.buffer, sampleRate: 16000 })
    await send({ type: 'live-audio', samples: silenceFrame.buffer, sampleRate: 16000 })
    await vi.waitFor(() => expect(translator).toHaveBeenCalledTimes(1))

    // Sesja B startuje, gdy tłumaczenie sesji A wciąż wisi; jej segment trafia do kolejki.
    await send({ type: 'live-start', sourceLang: 'es', targetLang: 'pl' })
    await send({ type: 'live-audio', samples: speechFrame.buffer, sampleRate: 16000 })
    await send({ type: 'live-audio', samples: silenceFrame.buffer, sampleRate: 16000 })

    // Koniec starej inferencji nie może zostawić segmentu B w kolejce bez pętli.
    resolveFirstTranslation([{ translation_text: 'Zdrowaś Maryjo po polsku' }])
    await flush()

    await vi.waitFor(() => expect(translator).toHaveBeenCalledTimes(2))
  })

  it('stop przejęty przez nowy start nie zwalnia modeli nowej sesji i nie publikuje live-stopped', async () => {
    const asr = Object.assign(
      vi.fn(async () => [{ text: 'Zdrowaś Maryjo' }]),
      { dispose: asrDispose },
    )
    let resolveInference: (value: unknown) => void = () => undefined
    const translator = Object.assign(
      vi.fn(
        () =>
          new Promise((resolve) => {
            resolveInference = resolve
          }),
      ),
      { dispose: translatorDispose },
    )

    const start = send({ type: 'live-start', sourceLang: 'fr', targetLang: 'pl' })
    await vi.waitFor(() => expect(pipelineCalls.length).toBe(1))
    resolvePending(asr)
    await vi.waitFor(() => expect(pipelineCalls.length).toBe(2))
    resolvePending(translator)
    await start

    await send({ type: 'live-audio', samples: speechFrame.buffer, sampleRate: 16000 })
    await send({ type: 'live-audio', samples: silenceFrame.buffer, sampleRate: 16000 })
    await vi.waitFor(() => expect(translator).toHaveBeenCalledTimes(1))

    // Stop czeka na trwającą inferencję, a w tym czasie użytkownik zaczyna nową sesję.
    const stopping = send({ type: 'live-stop' })
    await send({ type: 'live-start', sourceLang: 'es', targetLang: 'pl' })
    resolveInference([{ translation_text: 'Zdrowaś Maryjo po polsku' }])
    await stopping

    expect(asrDispose).not.toHaveBeenCalled()
    expect(translatorDispose).not.toHaveBeenCalled()
    expect(posted.filter((message) => message.type === 'live-ready')).toHaveLength(2)
    expect(posted.map((message) => message.type)).not.toContain('live-stopped')
  })

  it('błąd tłumaczenia pokazuje komunikat po polsku, a nie surowy tekst wyjątku', async () => {
    const asr = Object.assign(
      vi.fn(async () => [{ text: 'Zdrowaś Maryjo' }]),
      { dispose: asrDispose },
    )
    const translator = Object.assign(
      vi.fn(() => Promise.reject(new Error('tensor shape mismatch'))),
      { dispose: translatorDispose },
    )

    const start = send({ type: 'live-start', sourceLang: 'fr', targetLang: 'pl' })
    await vi.waitFor(() => expect(pipelineCalls.length).toBe(1))
    resolvePending(asr)
    await vi.waitFor(() => expect(pipelineCalls.length).toBe(2))
    resolvePending(translator)
    await start

    await send({ type: 'live-audio', samples: speechFrame.buffer, sampleRate: 16000 })
    await send({ type: 'live-audio', samples: silenceFrame.buffer, sampleRate: 16000 })
    await vi.waitFor(() => expect(posted.map((message) => message.type)).toContain('live-error'))

    expect(posted.find((message) => message.type === 'live-error')).toMatchObject({
      message: 'Nie udało się przetłumaczyć fragmentu mszy.',
    })
  })

  it('po pominięciu artefaktu transkrypcji i opróżnieniu kolejki wysyła live-stage: null', async () => {
    const asr = Object.assign(
      vi.fn(async () => [{ text: 'Dziękuję za obejrzenie' }]),
      { dispose: asrDispose },
    )
    const translator = Object.assign(
      vi.fn(async () => [{ translation_text: '' }]),
      { dispose: translatorDispose },
    )

    const start = send({ type: 'live-start', sourceLang: 'fr', targetLang: 'pl' })
    await vi.waitFor(() => expect(pipelineCalls.length).toBe(1))
    resolvePending(asr)
    await vi.waitFor(() => expect(pipelineCalls.length).toBe(2))
    resolvePending(translator)
    await start

    await send({ type: 'live-audio', samples: speechFrame.buffer, sampleRate: 16000 })
    await send({ type: 'live-audio', samples: silenceFrame.buffer, sampleRate: 16000 })
    await vi.waitFor(() => expect(posted.some((m) => m.type === 'live-stage' && m.stage === null)).toBe(true))
    expect(translator).not.toHaveBeenCalled()
  })

  it('msza na żywo wymusza m2m100_418M nawet gdy tłumacz dokumentów używa NLLB-200 (large)', async () => {
    const asr = Object.assign(
      vi.fn(async () => [{ text: 'Loué soit Jésus-Christ' }]),
      { dispose: asrDispose },
    )
    const translator = Object.assign(
      vi.fn(async () => [{ translation_text: 'Niech będzie pochwalony Jezus Chrystus' }]),
      { dispose: translatorDispose },
    )

    await send({ type: 'check-cache', mtModel: 'large' })
    const start = send({ type: 'live-start', sourceLang: 'fr', targetLang: 'pl' })
    await vi.waitFor(() => expect(pipelineCalls.length).toBe(1))
    resolvePending(asr)
    await vi.waitFor(() => expect(pipelineCalls.length).toBe(2))
    resolvePending(translator)
    await start

    expect(pipelineCalls[1]).toMatchObject({
      task: 'translation',
      model: 'Xenova/m2m100_418M',
    })

    await send({ type: 'live-audio', samples: speechFrame.buffer, sampleRate: 16000 })
    await send({ type: 'live-audio', samples: silenceFrame.buffer, sampleRate: 16000 })
    await vi.waitFor(() => expect(posted.some((m) => m.type === 'live-segment')).toBe(true))

    expect(translator).toHaveBeenCalledWith('Loué soit Jésus-Christ', { src_lang: 'fr', tgt_lang: 'pl' })
  })
})
