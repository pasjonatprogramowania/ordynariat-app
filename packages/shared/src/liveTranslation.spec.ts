import { describe, expect, it } from 'vitest'
import {
  applySourceGlossary,
  applyTargetGlossary,
  createLiveVadState,
  flushLiveVad,
  isTranscriptArtifact,
  liveModelCacheStatus,
  normalizeLiveTranscript,
  pushLiveVadFrame,
} from './liveTranslation.js'

const FRAME = 1024

/** Fala o zadanym RMS (amplituda = RMS * sqrt(2)). */
function frame(rms: number, samples = FRAME): Float32Array {
  const amplitude = rms * Math.SQRT2
  return Float32Array.from({ length: samples }, (_, i) => Math.sin(i / 7) * amplitude)
}

function pushSeconds(
  state: ReturnType<typeof createLiveVadState>,
  rms: number,
  seconds: number,
): Float32Array[] {
  const frames = Math.round((seconds * 16000) / FRAME)
  const segments: Float32Array[] = []
  for (let i = 0; i < frames; i += 1) segments.push(...pushLiveVadFrame(state, frame(rms)))
  return segments
}

describe('VAD mszy na żywo', () => {
  it('nie zwraca segmentu dla samej ciszy', () => {
    const state = createLiveVadState()
    expect(pushSeconds(state, 0.001, 5)).toEqual([])
    expect(flushLiveVad(state)).toEqual([])
  })

  it('zwraca segment mowy po 600 ms ciszy, z pre-rollem', () => {
    const state = createLiveVadState()
    pushSeconds(state, 0.001, 0.5)
    const segments = pushSeconds(state, 0.08, 1.2)
    expect(segments).toHaveLength(0)
    const afterSilence = pushSeconds(state, 0.001, 0.7)
    expect(segments.length + afterSilence.length).toBe(1)
    const [segment] = afterSilence
    expect(segment).toBeDefined()
    const seconds = (segment?.length ?? 0) / 16000
    expect(seconds).toBeGreaterThanOrEqual(1.1)
    expect(seconds).toBeLessThan(2.5)
  })

  it('odrzuca krótki trzask poniżej 500 ms', () => {
    const state = createLiveVadState()
    const segments = pushSeconds(state, 0.08, 0.25)
    const after = pushSeconds(state, 0.001, 1)
    expect(segments.length + after.length).toBe(0)
  })

  it('dzieli długą mowę na segmenty nie dłuższe niż 8 s', () => {
    const state = createLiveVadState()
    const segments = pushSeconds(state, 0.08, 10)
    expect(segments.length).toBeGreaterThanOrEqual(1)
    for (const segment of segments) {
      expect(segment.length / 16000).toBeLessThanOrEqual(8.1)
    }
  })

  it('flush zwraca trwającą mowę przy stopie', () => {
    const state = createLiveVadState()
    pushSeconds(state, 0.08, 1.5)
    const segments = flushLiveVad(state)
    expect(segments).toHaveLength(1)
    expect((segments[0]?.length ?? 0) / 16000).toBeGreaterThan(1)
  })

  it('nie emituje pojedynczego trzasku, nawet gdy pre-roll i ogon dopełniają limit', () => {
    const state = createLiveVadState()
    pushSeconds(state, 0.001, 0.5)
    const loud = pushLiveVadFrame(state, frame(0.08))
    expect(loud).toEqual([])
    const after = pushSeconds(state, 0.001, 0.7)
    expect(after).toEqual([])
  })

  it('po wymuszonym podziale nie przenosi starego pre-rolla i liczy ciszę otwarcia', () => {
    const state = createLiveVadState({ maxSegmentMs: 2000, minSpeechMs: 100 })
    const before = pushSeconds(state, 0.08, 2)
    expect(before).toEqual([])
    const split = pushLiveVadFrame(state, frame(0.001))
    expect(split).toHaveLength(1)
    expect(state.preRoll).toEqual([])
    expect(state.silenceSamples).toBe(FRAME)
  })
})

describe('normalizacja i filtr halucynacji', () => {
  it('czyści znaczniki muzyki i nadmiar spacji', () => {
    expect(normalizeLiveTranscript('  [Music]  Pan   z wami ♪  ')).toBe('Pan z wami')
  })

  it('zwija zapętlone słowa z dekodera', () => {
    expect(normalizeLiveTranscript('amen amen amen amen amen')).toBe('amen')
  })

  it('rozpoznaje typowe halucynacje Whispera', () => {
    expect(isTranscriptArtifact('Dziękuję za obejrzenie')).toBe(true)
    expect(isTranscriptArtifact('Sous-titres réalisés par Amara.org')).toBe(true)
    expect(isTranscriptArtifact('https://www.youtube.com/watch?v=abc')).toBe(true)
    expect(isTranscriptArtifact('Niech będzie pochwalony Jezus Chrystus')).toBe(false)
  })

  it('zwija zapętlone słowa z literami spoza ASCII', () => {
    expect(normalizeLiveTranscript('à à à à')).toBe('à')
    expect(normalizeLiveTranscript('été été été été')).toBe('été')
  })
})

describe('glosariusz liturgiczny', () => {
  it('przywraca poprawną pisownię terminów w tekście źródłowym', () => {
    expect(applySourceGlossary('jesus christ est le seigneur', 'fr')).toBe('Jésus Christ est le Seigneur')
  })

  it('zachowuje końcówkę fleksyjną, ale poprawia wielką literę w tłumaczeniu', () => {
    expect(applyTargetGlossary("l'eucharistie est le centre", 'podczas eucharystii i modlitwy', 'fr')).toBe(
      'podczas Eucharystii i modlitwy',
    )
  })

  it('nie zmienia tłumaczenia, gdy źródło nie zawiera terminu', () => {
    expect(applyTargetGlossary('bonjour', 'ewangelia dnia', 'fr')).toBe('ewangelia dnia')
  })

  it('rozpoznaje termin bezpośrednio przed znakiem interpunkcji', () => {
    expect(applyTargetGlossary("Jésus, l'Évangile.", 'ewangelia i jezus', 'fr')).toBe('Ewangelia i Jezus')
    expect(applyTargetGlossary('Amen!', 'amen', 'fr')).toBe('Amen')
  })
})

describe('kompletność cache modeli mszy', () => {
  const stt = 'onnx-community/whisper-base'
  const mt = 'Xenova/m2m100_418M'
  const STT_FILES = [
    'onnx/encoder_model_quantized.onnx',
    'onnx/decoder_model_merged_quantized.onnx',
    'config.json',
    'preprocessor_config.json',
    'generation_config.json',
    'tokenizer.json',
    'tokenizer_config.json',
  ]
  const MT_FILES = [
    'onnx/encoder_model_quantized.onnx',
    'onnx/decoder_model_merged_quantized.onnx',
    'config.json',
    'generation_config.json',
    'tokenizer.json',
    'tokenizer_config.json',
  ]
  const url = (modelId: string, file: string): string =>
    `https://huggingface.co/${modelId}/resolve/main/${file}`

  it('zgłasza komplet dopiero, gdy są wszystkie pliki obu modeli', () => {
    const urls = [...STT_FILES.map((file) => url(stt, file)), ...MT_FILES.map((file) => url(mt, file))]
    expect(liveModelCacheStatus(urls, { sttModelId: stt, mtModelId: mt })).toEqual({
      sttCached: true,
      mtCached: true,
    })
  })

  it('odrzuca wersję fp32 zamiast pliku kwantyzowanego', () => {
    const urls = [
      'onnx/encoder_model.onnx',
      ...STT_FILES.slice(1).map((file) => url(stt, file)),
      ...MT_FILES.map((file) => url(mt, file)),
    ]
    expect(liveModelCacheStatus(urls, { sttModelId: stt, mtModelId: mt }).sttCached).toBe(false)
  })

  it('odrzuca brak dekodera', () => {
    const urls = [
      ...STT_FILES.filter((file) => !file.includes('decoder')).map((file) => url(stt, file)),
      ...MT_FILES.map((file) => url(mt, file)),
    ]
    expect(liveModelCacheStatus(urls, { sttModelId: stt, mtModelId: mt }).sttCached).toBe(false)
  })

  it('nie wymaga opcjonalnego generation_config.json', () => {
    const withoutOptional = (files: string[]): string[] =>
      files.filter((file) => !file.includes('generation'))
    const urls = [
      ...withoutOptional(STT_FILES).map((file) => url(stt, file)),
      ...withoutOptional(MT_FILES).map((file) => url(mt, file)),
    ]
    expect(liveModelCacheStatus(urls, { sttModelId: stt, mtModelId: mt })).toEqual({
      sttCached: true,
      mtCached: true,
    })
  })

  it('nie liczy podobnego identyfikatora modelu', () => {
    const urls = [...STT_FILES.map((file) => url(`${stt}-x`, file)), ...MT_FILES.map((file) => url(mt, file))]
    expect(liveModelCacheStatus(urls, { sttModelId: stt, mtModelId: mt }).sttCached).toBe(false)
  })
})
