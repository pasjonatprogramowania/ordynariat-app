/**
 * Testy czystej logiki lokalnego tłumacza ONNX (ADR-0059).
 * Bez DOM i bez sieci — wyłącznie funkcje oraz stałe z `translator.ts`.
 */
import { describe, expect, it } from 'vitest'
import {
  ESTIMATED_MODELS_SIZE_MB,
  MAX_TRANSLATOR_FILE_BYTES,
  OCR_CACHE_NAME,
  OCR_MODEL_ID,
  TRANSLATION_MODEL_ID,
  TRANSLATOR_LANGUAGES,
  TRANSLATOR_STORAGE_KEY,
  TRANSFORMERS_CACHE_NAME,
  formatPercent,
  isAllowedModelUrl,
  normalizeOcrText,
  parseStoredModelsMeta,
  splitTextIntoChunks,
  storedModelsMetaSchema,
  validateTranslatorFile,
} from './translator.js'

const words = (value: string): string[] => value.match(/\S+/g) ?? []

const file = (name: string, type: string, size = 1024) => ({ name, type, size })

const poem = [
  "Demain, dès l'aube, à l'heure où blanchit la campagne,",
  "Je partirai. Vois-tu, je sais que tu m'attends.",
  '',
  "J'irai par la forêt, j'irai par la montagne.",
  'Je ne puis demeurer loin de toi plus longtemps.',
].join('\n')

const meta = {
  ocrModel: OCR_MODEL_ID,
  mtModel: TRANSLATION_MODEL_ID,
  downloadedAt: '2026-12-03T10:00:00.000Z',
}

describe('stałe tłumacza', () => {
  it('definiuje języki, modele i nazwy cache zgodnie z ADR-0059', () => {
    // Część wspólna m2m100 (100 języków) i Qwen3 (119 języków i dialektów) — ADR-0061.
    expect(TRANSLATOR_LANGUAGES).toHaveLength(80)
    expect(new Set(TRANSLATOR_LANGUAGES).size).toBe(80)
    for (const code of ['fr', 'pl', 'en', 'de', 'it', 'es', 'uk', 'pt', 'cs', 'zh', 'ja', 'ar', 'sw']) {
      expect(TRANSLATOR_LANGUAGES).toContain(code)
    }
    // m2m100 je zna, Qwen3 nie: weryfikator nie dałby rady, więc ich nie ma.
    for (const code of ['am', 'ha', 'yo', 'zu', 'wo', 'mn']) {
      expect(TRANSLATOR_LANGUAGES).not.toContain(code)
    }
    expect(OCR_MODEL_ID).toBe('llamaindex/OCRia-nano-1')
    expect(TRANSLATION_MODEL_ID).toBe('Xenova/m2m100_418M')
    expect(OCR_CACHE_NAME).toBe('ordynariat-onnx-ocr-v1')
    expect(TRANSFORMERS_CACHE_NAME).toBe('transformers-cache')
    expect(TRANSLATOR_STORAGE_KEY).toBe('ordynariat:local-translator:models-v1')
    expect(ESTIMATED_MODELS_SIZE_MB).toBe(605)
    expect(MAX_TRANSLATOR_FILE_BYTES).toBe(25 * 1024 * 1024)
  })
})

describe('normalizeOcrText', () => {
  it('zamienia CRLF i CR na LF', () => {
    expect(normalizeOcrText('a\r\nb\rc')).toBe('a\nb\nc')
  })

  it('usuwa końcowe spacje z każdej linii', () => {
    expect(normalizeOcrText('  a  \n b\t \n')).toBe('a\n b')
  })

  it('zwija trzy i więcej pustych linii do jednej przerwy akapitu', () => {
    expect(normalizeOcrText('a\n\n\n\nb')).toBe('a\n\nb')
  })

  it('przycina zewnętrzne białe znaki', () => {
    expect(normalizeOcrText('\n\n  a  \n\n')).toBe('a')
  })
})

describe('splitTextIntoChunks', () => {
  it('zwraca pustą tablicę dla tekstu złożonego z białych znaków', () => {
    expect(splitTextIntoChunks('   \n\n \t ')).toEqual([])
  })

  it('zachowuje strofy wiersza jako osobne fragmenty', () => {
    const chunks = splitTextIntoChunks(poem)

    expect(chunks).toHaveLength(2)
    expect(chunks[0]).toContain('Demain')
    expect(chunks[0]).toContain('Je partirai')
    expect(chunks[1]).toContain("J'irai par la forêt")
    expect(chunks[1]).toContain('plus longtemps')
    expect(chunks.every((chunk) => chunk.length <= 420)).toBe(true)
  })

  it('dzieli akapit po granicach zdań', () => {
    expect(splitTextIntoChunks('Ala ma kota. Kot ma Alę.', 15)).toEqual(['Ala ma kota.', 'Kot ma Alę.'])
  })

  it('dzieli zbyt długie zdanie po granicach słów', () => {
    const text = 'mot '.repeat(30).trim()
    const chunks = splitTextIntoChunks(text, 40)

    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.every((chunk) => chunk.length <= 40)).toBe(true)
    expect(chunks.every((chunk) => !chunk.startsWith(' '))).toBe(true)
    expect(words(chunks.join(' '))).toEqual(words(text))
  })

  it('tnie pojedyncze słowo dłuższe niż limit', () => {
    const token = 'x'.repeat(30)
    const chunks = splitTextIntoChunks(token, 12)

    expect(chunks).toEqual(['x'.repeat(12), 'x'.repeat(12), 'x'.repeat(6)])
  })

  it('zachowuje wszystkie słowa w kolejności', () => {
    const text = `${poem}\n\n${'Une phrase moyenne avec plusieurs mots. '.repeat(12)}`
    const chunks = splitTextIntoChunks(text, 80)

    expect(words(chunks.join(' '))).toEqual(words(normalizeOcrText(text)))
    expect(chunks.every((chunk) => chunk.length <= 80)).toBe(true)
  })
})

describe('validateTranslatorFile', () => {
  it('rozpoznaje JPEG, PNG, PDF i TXT', () => {
    expect(validateTranslatorFile(file('zdjecie.jpg', 'image/jpeg'))).toEqual({
      ok: true,
      kind: 'image',
    })
    expect(validateTranslatorFile(file('zdjecie.png', 'image/png'))).toEqual({
      ok: true,
      kind: 'image',
    })
    expect(validateTranslatorFile(file('dokument.pdf', 'application/pdf'))).toEqual({
      ok: true,
      kind: 'pdf',
    })
    expect(validateTranslatorFile(file('notatka.txt', 'text/plain'))).toEqual({
      ok: true,
      kind: 'text',
    })
  })

  it('rozpoznaje rozszerzenie niezależnie od wielkości liter', () => {
    expect(validateTranslatorFile(file('ZDJECIE.JPG', ''))).toEqual({
      ok: true,
      kind: 'image',
    })
  })

  it('odrzuca pusty plik', () => {
    expect(validateTranslatorFile(file('pusty.jpg', 'image/jpeg', 0))).toEqual({
      ok: false,
      reason: 'empty',
    })
  })

  it('odrzuca plik większy niż 25 MB', () => {
    expect(
      validateTranslatorFile(file('duzy.pdf', 'application/pdf', MAX_TRANSLATOR_FILE_BYTES + 1)),
    ).toEqual({ ok: false, reason: 'tooLarge' })
  })

  it('przyjmuje plik dokładnie 25 MB', () => {
    expect(validateTranslatorFile(file('granica.pdf', 'application/pdf', MAX_TRANSLATOR_FILE_BYTES))).toEqual(
      { ok: true, kind: 'pdf' },
    )
  })

  it('odrzuca nieobsługiwane formaty', () => {
    expect(validateTranslatorFile(file('wirus.exe', 'application/x-msdownload'))).toEqual({
      ok: false,
      reason: 'unsupported',
    })
    expect(validateTranslatorFile(file('archiwum.zip', 'application/zip'))).toEqual({
      ok: false,
      reason: 'unsupported',
    })
  })
})

describe('isAllowedModelUrl', () => {
  it('przyjmuje HTTPS z huggingface.co i subdomen hf.co', () => {
    expect(isAllowedModelUrl('https://huggingface.co/Xenova/m2m100_418M/resolve/main/config.json')).toBe(true)
    expect(isAllowedModelUrl('https://cas-bridge.xethub.hf.co/xet-bridge-us/abc')).toBe(true)
  })

  it('odrzuca HTTP, obce domeny i próby obejścia', () => {
    expect(isAllowedModelUrl('http://huggingface.co/model')).toBe(false)
    expect(isAllowedModelUrl('https://evil-hf.co/model')).toBe(false)
    expect(isAllowedModelUrl('https://huggingface.co.evil.com/model')).toBe(false)
    expect(isAllowedModelUrl('https://huggingface.co@evil.com/model')).toBe(false)
    expect(isAllowedModelUrl('javascript:alert(1)')).toBe(false)
    expect(isAllowedModelUrl('http://127.0.0.1/model')).toBe(false)
    expect(isAllowedModelUrl('https://localhost/model')).toBe(false)
    expect(isAllowedModelUrl('nie-url')).toBe(false)
  })
})

describe('formatPercent', () => {
  it('liczy procent jako liczbę całkowitą', () => {
    expect(formatPercent(500, 1000)).toBe(50)
    expect(formatPercent(1, 3)).toBe(33)
    expect(formatPercent(2, 3)).toBe(67)
  })

  it('zwraca 0 dla zera i wartości ujemnych', () => {
    expect(formatPercent(0, 1000)).toBe(0)
    expect(formatPercent(-5, 100)).toBe(0)
  })

  it('ogranicza wynik do 100', () => {
    expect(formatPercent(1000, 1000)).toBe(100)
    expect(formatPercent(2000, 1000)).toBe(100)
  })

  it('zwraca 0 dla niepoprawnych danych wejściowych', () => {
    expect(formatPercent(50, 0)).toBe(0)
    expect(formatPercent(50, -1)).toBe(0)
    expect(formatPercent(50, Number.NaN)).toBe(0)
    expect(formatPercent(50, Number.POSITIVE_INFINITY)).toBe(0)
    expect(formatPercent(Number.NaN, 100)).toBe(0)
  })
})

describe('parseStoredModelsMeta', () => {
  it('parsuje poprawne metadane', () => {
    expect(parseStoredModelsMeta(JSON.stringify(meta))).toEqual(meta)
  })

  it('zwraca null dla braku danych', () => {
    expect(parseStoredModelsMeta(null)).toBeNull()
  })

  it('zwraca null dla uszkodzonego JSON', () => {
    expect(parseStoredModelsMeta('{nie-json')).toBeNull()
  })

  it('zwraca null, gdy brakuje wymaganych pól', () => {
    expect(parseStoredModelsMeta(JSON.stringify({ ocrModel: OCR_MODEL_ID }))).toBeNull()
    expect(parseStoredModelsMeta(JSON.stringify({ ...meta, downloadedAt: 123 }))).toBeNull()
  })

  it('schema akceptuje pełny obiekt', () => {
    expect(storedModelsMetaSchema.safeParse(meta).success).toBe(true)
  })
})

describe('splitTextIntoChunks — pisma bez spacji', () => {
  it('dzieli chiński akapit po „。”, a nie w połowie zdania', () => {
    const sentence = `${'朝圣者在大教堂前集合'.repeat(15)}。`
    const chunks = splitTextIntoChunks(sentence.repeat(4), 420)
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) expect(chunk.endsWith('。')).toBe(true)
    // Zdania w jednym fragmencie łączy spacja — dla m2m100 bez znaczenia, treść bez strat.
    expect(chunks.join('').replace(/ /g, '')).toBe(sentence.repeat(4))
  })
})
