import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CloudflareAiRepository } from '@ordynariat/api-client'
import { PocketBaseClient } from '@ordynariat/api-client/client'
import {
  CLOUDFLARE_CONSENT_VERSION,
  CLOUDFLARE_TRANSCRIPTION_CONSENT_KEY,
  encodePcm16WavBase64,
} from '@ordynariat/shared'
import { recordingToWavBlob, useLiveConversation } from '../useLiveConversation'

const DECODED_SAMPLES = new Float32Array([0, 0.5, -0.5])

function stubAudioContext(buffer: {
  numberOfChannels: number
  sampleRate: number
  length: number
  getChannelData: (channel: number) => Float32Array
}): void {
  vi.stubGlobal(
    'AudioContext',
    class {
      decodeAudioData = vi.fn(async () => buffer)
      close = vi.fn(async () => undefined)
    },
  )
}

const defaultAudioBuffer = () => ({
  numberOfChannels: 1,
  sampleRate: 16000,
  length: DECODED_SAMPLES.length,
  getChannelData: () => DECODED_SAMPLES,
})

class FakeTrack {
  stop = vi.fn()
}

class FakeMediaRecorder {
  static instances: FakeMediaRecorder[] = []
  state: 'inactive' | 'recording' = 'inactive'
  mimeType = 'audio/webm'
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  onerror: (() => void) | null = null
  readonly stream: { getTracks: () => FakeTrack[] }

  constructor(stream: { getTracks: () => FakeTrack[] }) {
    this.stream = stream
    FakeMediaRecorder.instances.push(this)
  }

  start(): void {
    this.state = 'recording'
  }

  stop(): void {
    this.state = 'inactive'
    this.ondataavailable?.({ data: new Blob(['audio-bytes'], { type: 'audio/webm' }) })
    this.onstop?.()
  }
}

function memoryStorage(
  seed: Record<string, string> = {},
): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const data = new Map(Object.entries(seed))
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
    removeItem: (key) => {
      data.delete(key)
    },
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function createHarness(
  options: { online?: boolean; authenticated?: boolean; storage?: ReturnType<typeof memoryStorage> } = {},
) {
  let clock = 1000
  const tracks = [new FakeTrack(), new FakeTrack()]
  const getUserMedia = vi.fn(async () => ({ getTracks: () => tracks }))
  const fetchMock = vi.fn()
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder)
  vi.stubGlobal('fetch', fetchMock)
  stubAudioContext(defaultAudioBuffer())
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia },
  })
  let online = options.online ?? true
  const conversation = useLiveConversation({
    cloudflareClient: new CloudflareAiRepository(new PocketBaseClient('http://api.test')),
    storage:
      options.storage ??
      memoryStorage({ [CLOUDFLARE_TRANSCRIPTION_CONSENT_KEY]: CLOUDFLARE_CONSENT_VERSION }),
    isAuthenticated: () => options.authenticated ?? true,
    isOnline: () => online,
    now: () => clock,
  })
  return {
    conversation,
    fetchMock,
    getUserMedia,
    tracks,
    setClock: (next: number) => {
      clock = next
    },
    setOnline: (next: boolean) => {
      online = next
    },
  }
}

const flush = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0))
  await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('useLiveConversation (ADR-0099)', () => {
  beforeEach(() => {
    FakeMediaRecorder.instances = []
    localStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it('nagrywa fragment MediaRecorder i wysyła base64 przez trasę transcribe z językiem mówcy', async () => {
    const { conversation, fetchMock, setClock } = createHarness()
    fetchMock.mockResolvedValue(
      jsonResponse({ sourceText: 'Dzień dobry', translatedText: 'Bonjour', model: 'whisper' }),
    )

    await conversation.startRecording('pl')
    expect(conversation.status.value).toBe('recording')
    expect(conversation.recordingSpeaker.value).toBe('pl')
    expect(FakeMediaRecorder.instances).toHaveLength(1)

    setClock(4250)
    await conversation.stopRecording()
    await flush()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('http://api.test/api/ordynariat/ai/cloudflare/transcribe')
    expect(JSON.parse(String(init.body))).toEqual({
      audioBase64: encodePcm16WavBase64(DECODED_SAMPLES, 16000),
      sourceLang: 'pl',
      targetLang: 'fr',
    })
    expect(conversation.status.value).toBe('idle')
    expect(conversation.errorCode.value).toBeNull()
    expect(conversation.utterances.value).toEqual([
      {
        id: 1,
        speaker: 'pl',
        sourceLang: 'pl',
        targetLang: 'fr',
        sourceText: 'Dzień dobry',
        translatedText: 'Bonjour',
        durationMs: 3250,
      },
    ])
  })

  it('mówca w języku rozmówcy tłumaczy na polski i dymki układają się naprzemiennie', async () => {
    const { conversation, fetchMock } = createHarness()
    conversation.otherLang.value = 'it'
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ sourceText: 'Cześć', translatedText: 'Ciao', model: 'whisper' }))
      .mockResolvedValueOnce(
        jsonResponse({ sourceText: 'Buongiorno', translatedText: 'Dzień dobry', model: 'whisper' }),
      )

    await conversation.startRecording('pl')
    await conversation.stopRecording()
    await flush()

    await conversation.startRecording('other')
    await conversation.stopRecording()
    await flush()

    const bodies = fetchMock.mock.calls.map((call) => JSON.parse(String((call[1] as RequestInit).body)))
    expect(bodies[0]).toMatchObject({ sourceLang: 'pl', targetLang: 'it' })
    expect(bodies[1]).toMatchObject({ sourceLang: 'it', targetLang: 'pl' })
    expect(conversation.utterances.value.map((u) => [u.speaker, u.sourceText, u.translatedText])).toEqual([
      ['pl', 'Cześć', 'Ciao'],
      ['other', 'Buongiorno', 'Dzień dobry'],
    ])
  })

  it('nie pozwala nagrywać bez zgody, logowania ani sieci i pokazuje jawny stan', async () => {
    const withoutConsent = createHarness({ storage: memoryStorage() })
    await withoutConsent.conversation.startRecording('pl')
    expect(withoutConsent.conversation.status.value).toBe('error')
    expect(withoutConsent.conversation.errorCode.value).toBe('CONSENT')
    expect(withoutConsent.getUserMedia).not.toHaveBeenCalled()

    const guest = createHarness({ authenticated: false })
    await guest.conversation.startRecording('pl')
    expect(guest.conversation.status.value).toBe('error')
    expect(guest.conversation.errorCode.value).toBe('AUTH')

    const offline = createHarness({ online: false })
    expect(offline.conversation.status.value).toBe('offline')
    expect(offline.conversation.errorCode.value).toBe('OFFLINE')
    await offline.conversation.startRecording('pl')
    expect(offline.conversation.status.value).toBe('offline')
    expect(offline.conversation.errorCode.value).toBe('OFFLINE')
    expect(offline.getUserMedia).not.toHaveBeenCalled()
  })

  it('zapisuje i usuwa zgodę pod wspólnym kluczem Cloudflare', () => {
    const storage = memoryStorage()
    const { conversation } = createHarness({ storage })
    expect(conversation.consent.value).toBe(false)
    conversation.acceptConsent()
    expect(conversation.consent.value).toBe(true)
    expect(storage.getItem(CLOUDFLARE_TRANSCRIPTION_CONSENT_KEY)).toBe(CLOUDFLARE_CONSENT_VERSION)
    conversation.revokeConsent()
    expect(conversation.consent.value).toBe(false)
    expect(storage.getItem(CLOUDFLARE_TRANSCRIPTION_CONSENT_KEY)).toBeNull()
  })

  it('wysyła nagranie jako blob audio/wav zakodowany tą samą ścieżką co Msza', async () => {
    stubAudioContext(defaultAudioBuffer())
    const wav = await recordingToWavBlob(new Blob(['audio-bytes'], { type: 'audio/webm' }))
    expect(wav.type).toBe('audio/wav')
    const actual = new Uint8Array(await wav.arrayBuffer())
    const expected = Uint8Array.from(atob(encodePcm16WavBase64(DECODED_SAMPLES, 16000)), (char) =>
      char.charCodeAt(0),
    )
    const ascii = (bytes: Uint8Array): string => String.fromCharCode(...bytes)
    expect(ascii(actual.subarray(0, 4))).toBe('RIFF')
    expect(ascii(actual.subarray(8, 12))).toBe('WAVE')
    expect(Array.from(actual)).toEqual(Array.from(expected))
  })

  it('przerabia nagranie 48 kHz stereo na mono 16 kHz WAV', async () => {
    const left = new Float32Array([1, 1, 1, 1, 1, 1])
    const right = new Float32Array([-1, -1, -1, -1, -1, -1])
    stubAudioContext({
      numberOfChannels: 2,
      sampleRate: 48000,
      length: 6,
      getChannelData: (channel) => (channel === 0 ? left : right),
    })
    const wav = await recordingToWavBlob(new Blob(['audio-bytes'], { type: 'audio/webm' }))
    const bytes = new Uint8Array(await wav.arrayBuffer())
    const view = new DataView(bytes.buffer)
    expect(view.getUint32(24, true)).toBe(16000)
    expect(view.getUint32(40, true)).toBe(2 * 2)
    expect(view.getInt16(44, true)).toBe(0)
    expect(view.getInt16(46, true)).toBe(0)
  })

  it('mapuje błędy mikrofonu, 401, 429, 503 i brak sieci na kody komunikatów', async () => {
    const denied = createHarness()
    denied.getUserMedia.mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'NotAllowedError' }))
    await denied.conversation.startRecording('pl')
    expect(denied.conversation.status.value).toBe('error')
    expect(denied.conversation.errorCode.value).toBe('MIC_DENIED')

    const cases: Array<[number, string, string]> = [
      [401, 'error', 'AUTH'],
      [429, 'error', 'LIMIT'],
      [503, 'error', 'UNAVAILABLE'],
      [500, 'error', 'FAILED'],
    ]
    for (const [statusCode, expectedStatus, expectedCode] of cases) {
      const { conversation, fetchMock } = createHarness()
      fetchMock.mockResolvedValue(jsonResponse({ message: 'err' }, statusCode))
      await conversation.startRecording('pl')
      await conversation.stopRecording()
      await flush()
      expect(conversation.status.value).toBe(expectedStatus)
      expect(conversation.errorCode.value).toBe(expectedCode)
      expect(conversation.utterances.value).toHaveLength(0)
    }

    const network = createHarness()
    network.fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await network.conversation.startRecording('pl')
    await network.conversation.stopRecording()
    await flush()
    expect(network.conversation.errorCode.value).toBe('OFFLINE')
  })

  it('mapuje 403 na osobny stan wyłączonej funkcji dla grupy, nie ogólny błąd', async () => {
    const { conversation, fetchMock } = createHarness()
    fetchMock.mockResolvedValue(jsonResponse({ error: 'feature.disabled' }, 403))
    await conversation.startRecording('pl')
    await conversation.stopRecording()
    await flush()
    expect(conversation.status.value).toBe('error')
    expect(conversation.errorCode.value).toBe('DISABLED')
    expect(conversation.errorCode.value).not.toBe('FAILED')
    expect(conversation.utterances.value).toHaveLength(0)
  })

  it('pusta transkrypcja nie tworzy dymka i pokazuje komunikat', async () => {
    const { conversation, fetchMock } = createHarness()
    fetchMock.mockResolvedValue(jsonResponse({ sourceText: '  ', translatedText: '', model: 'whisper' }))
    await conversation.startRecording('pl')
    await conversation.stopRecording()
    await flush()
    expect(conversation.status.value).toBe('error')
    expect(conversation.errorCode.value).toBe('EMPTY')
    expect(conversation.utterances.value).toHaveLength(0)
  })

  it('kolejkuje wypowiedzi i ignoruje start nagrywania w trakcie przetwarzania', async () => {
    const { conversation, fetchMock } = createHarness()
    const deferred: { resolve?: (value: Response) => void } = {}
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          deferred.resolve = resolve
        }),
    )
    await conversation.startRecording('pl')
    await conversation.stopRecording()
    expect(conversation.status.value).toBe('processing')
    await conversation.startRecording('other')
    expect(FakeMediaRecorder.instances).toHaveLength(1)
    deferred.resolve?.(jsonResponse({ sourceText: 'Raz', translatedText: 'Un', model: 'whisper' }))
    await flush()
    expect(conversation.status.value).toBe('idle')
    expect(conversation.utterances.value).toHaveLength(1)
  })

  it('czyści historię rozmowy, a dispose zwalnia mikrofon', async () => {
    const { conversation, tracks } = createHarness()
    await conversation.startRecording('pl')
    conversation.clear()
    expect(conversation.utterances.value).toHaveLength(0)
    conversation.dispose()
    expect(tracks.every((track) => track.stop.mock.calls.length > 0)).toBe(true)
  })
})
