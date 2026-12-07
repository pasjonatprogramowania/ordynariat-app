import { describe, expect, it } from 'vitest'
import {
  applySourceGlossary,
  applyTargetGlossary,
  createLiveVadState,
  flushLiveVad,
  isTranscriptArtifact,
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
})
