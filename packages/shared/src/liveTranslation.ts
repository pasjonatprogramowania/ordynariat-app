/**
 * Logika mszy tłumaczonej na żywo (issue #409, ADR-0069).
 *
 * Czyste funkcje bez DOM: detekcja mowy (VAD) na strumieniu 16 kHz, porządkowanie
 * transkrypcji Whispera, filtr halucynacji i glosariusz liturgiczny. Worker i UI
 * korzystają z tego samego kontraktu, więc zachowanie da się testować bez modeli.
 */
import type { TranslatorLangCode } from './translator.js'

/** Języki źródłowe dostępne w trybie „Msza”; docelowy jest zawsze polski. */
export const LIVE_SOURCE_LANGUAGES = ['fr', 'en', 'it', 'de', 'es'] as const
export type LiveSourceLang = (typeof LIVE_SOURCE_LANGUAGES)[number]

export const LIVE_SAMPLE_RATE = 16000
/** Rozmiar ramki z AudioWorklet: 1024 próbki = 64 ms. */
export const LIVE_FRAME_SAMPLES = 1024

/** Whisper-base (q8) — kompromis jakości francuskiego i czasu na telefonie. */
export const STT_MODEL_ID = 'onnx-community/whisper-base'
/** Szacunek pobrania: Whisper-base q8 + m2m100_418M q8 (ten sam co w /tlumacz). */
export const LIVE_MODELS_ESTIMATED_MB = 600

/** Jedna linia napisów z czasem przetwarzania (do diagnostyki opóźnienia). */
export interface LiveSubtitle {
  id: string
  sourceText: string
  translatedText: string
  durationMs: number
  latencyMs: number
}

export interface LiveVadOptions {
  /** Próg RMS dla mowy; podnoszony przez adaptacyjny poziom szumu. */
  speechThreshold: number
  /** Mnożnik lokalnego poziomu szumu, poniżej którego ramka jest ciszą. */
  noiseMultiplier: number
  /** Cisza kończąca segment (ms). */
  silenceHoldMs: number
  /** Najkrótszy segment, który warto transkrybować (ms). */
  minSpeechMs: number
  /** Twardy limit długości segmentu (ms) — chroni opóźnienie kolejki. */
  maxSegmentMs: number
  /** Bufor sprzed detekcji mowy, żeby nie uciąć pierwszej sylaby (ms). */
  preRollMs: number
  /** Ile ciszy zostawić na końcu segmentu (ms). */
  tailSilenceMs: number
}

export const LIVE_VAD_DEFAULTS: LiveVadOptions = {
  speechThreshold: 0.012,
  noiseMultiplier: 2.5,
  silenceHoldMs: 600,
  minSpeechMs: 500,
  maxSegmentMs: 8000,
  preRollMs: 300,
  tailSilenceMs: 160,
}

export interface LiveVadState {
  readonly options: LiveVadOptions
  noiseFloor: number
  active: boolean
  preRoll: Float32Array[]
  parts: Float32Array[]
  samples: number
  /** Próbki mowy od otwarcia segmentu, bez pre-rolla i ciszy na końcu. */
  speechSamples: number
  silenceSamples: number
}

export function createLiveVadState(options: Partial<LiveVadOptions> = {}): LiveVadState {
  return {
    options: { ...LIVE_VAD_DEFAULTS, ...options },
    noiseFloor: 0.003,
    active: false,
    preRoll: [],
    parts: [],
    samples: 0,
    speechSamples: 0,
    silenceSamples: 0,
  }
}

const msToSamples = (ms: number): number => Math.round((ms / 1000) * LIVE_SAMPLE_RATE)

function frameRms(frame: Float32Array): number {
  if (!frame.length) return 0
  let sum = 0
  for (const sample of frame) sum += sample * sample
  return Math.sqrt(sum / frame.length)
}

function resetSegment(state: LiveVadState): void {
  state.active = false
  state.parts = []
  state.samples = 0
  state.speechSamples = 0
  state.silenceSamples = 0
  state.preRoll = []
}

/** Zwraca gotowy segment (bez ogona ciszy) i czyści stan aktywnego segmentu. */
function emitSegment(state: LiveVadState): Float32Array | null {
  const trim = Math.max(0, state.silenceSamples - msToSamples(state.options.tailSilenceMs))
  const total = Math.max(0, state.samples - trim)
  const minSamples = msToSamples(state.options.minSpeechMs)

  let segment: Float32Array | null = null
  if (state.speechSamples >= minSamples) {
    segment = new Float32Array(total)
    let offset = 0
    for (const part of state.parts) {
      if (offset >= total) break
      const take = Math.min(part.length, total - offset)
      segment.set(part.subarray(0, take), offset)
      offset += take
    }
  }

  // Ogon ciszy zostaje jako pre-roll następnego segmentu.
  const keepFrames = Math.max(1, Math.ceil(msToSamples(state.options.preRollMs) / LIVE_FRAME_SAMPLES))
  const tail = state.parts.slice(-keepFrames).map((part) => part.slice())
  resetSegment(state)
  state.preRoll = tail
  return segment
}

/**
 * Przetwarza jedną ramkę audio. Zwraca zero lub więcej ukończonych segmentów mowy
 * (tablice próbek 16 kHz mono), gotowych do transkrypcji.
 */
export function pushLiveVadFrame(state: LiveVadState, frame: Float32Array): Float32Array[] {
  if (!frame.length) return []
  const threshold = Math.max(state.options.speechThreshold, state.noiseFloor * state.options.noiseMultiplier)
  const rms = frameRms(frame)

  if (!state.active) {
    if (rms < threshold) {
      state.noiseFloor = state.noiseFloor * 0.92 + rms * 0.08
      state.preRoll.push(frame.slice())
      const maxPreRoll = Math.max(1, Math.ceil(msToSamples(state.options.preRollMs) / LIVE_FRAME_SAMPLES))
      while (state.preRoll.length > maxPreRoll) state.preRoll.shift()
      return []
    }

    state.active = true
    state.parts = [...state.preRoll.map((part) => part.slice()), frame.slice()]
    state.samples = state.parts.reduce((sum, part) => sum + part.length, 0)
    state.speechSamples = frame.length
    state.silenceSamples = 0
    state.preRoll = []
    return []
  }

  const maxSamples = msToSamples(state.options.maxSegmentMs)
  if (state.samples + frame.length > maxSamples) {
    const segment = emitSegment(state)
    // Mowa trwa dalej: bieżąca ramka otwiera nowy segment bez starego pre-rolla,
    // a jej poziom decyduje, czy liczy się jako mowa, czy jako cisza.
    const loud = rms >= threshold
    state.active = true
    state.parts = [frame.slice()]
    state.samples = frame.length
    state.speechSamples = loud ? frame.length : 0
    state.silenceSamples = loud ? 0 : frame.length
    state.preRoll = []
    return segment ? [segment] : []
  }

  state.parts.push(frame.slice())
  state.samples += frame.length
  if (rms >= threshold) {
    state.silenceSamples = 0
    state.speechSamples += frame.length
  } else {
    state.silenceSamples += frame.length
  }

  if (state.silenceSamples >= msToSamples(state.options.silenceHoldMs)) {
    const segment = emitSegment(state)
    return segment ? [segment] : []
  }
  return []
}

/** Kończy sesję: zwraca trwający segment, jeśli ma sensowną długość. */
export function flushLiveVad(state: LiveVadState): Float32Array[] {
  if (!state.active) {
    resetSegment(state)
    return []
  }
  const segment = emitSegment(state)
  return segment ? [segment] : []
}

const TAG_PATTERN = /[[(](?:music|muzyka|applause|oklaski|laughter|śmiech|sighs)[\])]/giu
const REPEATED_WORD = /(?<![\p{L}'])([\p{L}']+)(?:\s+\1){3,}(?![\p{L}'])/giu

/**
 * Porządkuje wynik Whispera: znaczniki muzyki, nadmiar spacji, zapętlone słowa
 * (typowa awaria dekodera) i puste wyniki. Nie zmienia treści zdań.
 */
export function normalizeLiveTranscript(raw: string): string {
  const text = raw
    .replace(TAG_PATTERN, ' ')
    .replace(/[♪♫]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .replace(REPEATED_WORD, '$1')
    .replace(/\s+([,.!?;:])/gu, '$1')
    .trim()
  return /[\p{L}\p{N}]/u.test(text) ? text : ''
}

const ARTIFACTS = [
  /^(dziękuję|dziękujemy)(?!\p{L}).*(obejrzenie|uwag)/iu,
  /^(thank you|thanks)\b.*watching/iu,
  /sous-titres?\b/iu,
  /amara\.org/iu,
  /^https?:\/\//iu,
  /^www\./iu,
  /^napisy (polskie|created)\b/iu,
]

/** Halucynacje Whispera na ciszy/śpiewie: nie pokazujemy ich jako tłumaczenia mszy. */
export function isTranscriptArtifact(text: string): boolean {
  const normalized = normalizeLiveTranscript(text)
  if (!normalized) return true
  return ARTIFACTS.some((pattern) => pattern.test(normalized))
}

interface GlossaryEntry {
  /** Kanoniczna pisownia w tekście źródłowym (per język). */
  sources: Partial<Record<LiveSourceLang, string[]>>
  /** Rdzeń polskiego terminu do poprawy wielkiej litery (bez końcówki fleksyjnej). */
  targetStem?: string
}

/** Terminy, których Whisper i m2m100 mylą najczęściej; pisownia, nie odmiana. */
const GLOSSARY: GlossaryEntry[] = [
  {
    sources: { fr: ['Jésus'], en: ['Jesus'], it: ['Gesù'], de: ['Jesus'], es: ['Jesús'] },
    targetStem: 'jezus',
  },
  {
    sources: { fr: ['Christ'], en: ['Christ'], it: ['Cristo'], de: ['Christus'], es: ['Cristo'] },
    targetStem: 'chrystus',
  },
  {
    sources: { fr: ['Marie'], en: ['Mary'], it: ['Maria'], de: ['Maria'], es: ['María'] },
    targetStem: 'maryj',
  },
  {
    sources: {
      fr: ['Eucharistie'],
      en: ['Eucharist'],
      it: ['Eucaristia'],
      de: ['Eucharistie'],
      es: ['Eucaristía'],
    },
    targetStem: 'eucharyst',
  },
  {
    sources: {
      fr: ['Évangile'],
      en: ['Gospel'],
      it: ['Vangelo'],
      de: ['Evangelium'],
      es: ['Evangelio'],
    },
    targetStem: 'ewangel',
  },
  {
    sources: {
      fr: ['homélie'],
      en: ['homily'],
      it: ['omelia'],
      de: ['Predigt'],
      es: ['homilía'],
    },
    targetStem: 'homili',
  },
  {
    sources: {
      fr: ['Alléluia'],
      en: ['Hallelujah', 'Alleluia'],
      it: ['Alleluia'],
      de: ['Halleluja'],
      es: ['Aleluya'],
    },
    targetStem: 'alleluj',
  },
  {
    sources: { fr: ['Amen'], en: ['Amen'], it: ['Amen'], de: ['Amen'], es: ['Amén'] },
    targetStem: 'amen',
  },
  { sources: { fr: ['Seigneur'], en: ['Lord'], de: ['Herr'], es: ['Señor'] } },
  { sources: { fr: ['Église'], en: ['Church'], it: ['Chiesa'], de: ['Kirche'], es: ['Iglesia'] } },
]

const normalizeForMatch = (value: string): string =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/[’']/gu, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')

/** Zawęża kod języka do języków trybu „Msza” bez rzutowania typu. */
const isLiveSourceLang = (lang: string): lang is LiveSourceLang =>
  LIVE_SOURCE_LANGUAGES.some((known) => known === lang)

const sourceLookups = new Map<string, Map<string, string>>()
for (const entry of GLOSSARY) {
  for (const lang of LIVE_SOURCE_LANGUAGES) {
    const variants = entry.sources[lang] ?? []
    let lookup = sourceLookups.get(lang)
    if (!lookup) {
      lookup = new Map()
      sourceLookups.set(lang, lookup)
    }
    for (const variant of variants) lookup.set(normalizeForMatch(variant), variant)
  }
}

/** Przywraca kanoniczną pisownię terminów w transkrypcji (np. „jesus” → „Jésus”). */
export function applySourceGlossary(text: string, sourceLang: TranslatorLangCode): string {
  const lookup = sourceLookups.get(sourceLang)
  if (!lookup) return text
  return text.replace(/\p{L}+/gu, (word) => lookup.get(normalizeForMatch(word)) ?? word)
}

/** Poprawia wielką literę polskiego terminu, gdy występuje w zdaniu źródłowym. */
export function applyTargetGlossary(
  sourceText: string,
  translatedText: string,
  sourceLang: TranslatorLangCode,
): string {
  const normalizedSource = ` ${normalizeForMatch(sourceText)} `
  let result = translatedText
  for (const entry of GLOSSARY) {
    if (!entry.targetStem) continue
    const variants = isLiveSourceLang(sourceLang) ? (entry.sources[sourceLang] ?? []) : []
    const mentioned = variants.some((variant) => normalizedSource.includes(` ${normalizeForMatch(variant)} `))
    if (!mentioned) continue
    const pattern = new RegExp(`(^|[^\\p{L}])(${escapeRegex(entry.targetStem)}\\p{L}*)`, 'giu')
    result = result.replace(pattern, (_match, prefix: string, word: string) => {
      return `${prefix}${word.charAt(0).toUpperCase()}${word.slice(1)}`
    })
  }
  return result
}

/** Pliki, bez których model nie wczyta się offline (wagi q8, konfiguracja i tokenizer). */
const STT_CACHE_FILES: readonly string[] = [
  'onnx/encoder_model_quantized.onnx',
  'onnx/decoder_model_merged_quantized.onnx',
  'config.json',
  'preprocessor_config.json',
  'tokenizer.json',
  'tokenizer_config.json',
]
const MT_CACHE_FILES: readonly string[] = [
  'onnx/encoder_model_quantized.onnx',
  'onnx/decoder_model_merged_quantized.onnx',
  'config.json',
  'tokenizer.json',
  'tokenizer_config.json',
]

function hasAllModelFiles(cachedUrls: readonly string[], modelId: string, files: readonly string[]): boolean {
  const scope = `/${modelId}/`
  return files.every((file) => cachedUrls.some((url) => url.includes(scope) && url.endsWith(`/${file}`)))
}

/**
 * Model liczy się jako pobrany tylko z kompletem plików. Przerwane pobranie (sam
 * encoder albo brak dekodera) nie może wyglądać jak gotowy tryb offline.
 * `generation_config.json` biblioteka traktuje jako opcjonalny, więc go nie wymagamy.
 */
export function liveModelCacheStatus(
  cachedUrls: readonly string[],
  models: { sttModelId: string; mtModelId: string },
): { sttCached: boolean; mtCached: boolean } {
  return {
    sttCached: hasAllModelFiles(cachedUrls, models.sttModelId, STT_CACHE_FILES),
    mtCached: hasAllModelFiles(cachedUrls, models.mtModelId, MT_CACHE_FILES),
  }
}
