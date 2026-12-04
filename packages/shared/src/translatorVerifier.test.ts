/**
 * Testy czystej logiki weryfikatora tłumaczeń (ADR-0061): prompt, parser odpowiedzi
 * modelu i wybór wariantu wag. Bez DOM i bez sieci.
 */
import { describe, expect, it } from 'vitest'
import {
  VERIFIER_MODEL_ID,
  buildVerifierMessages,
  extractGeneratedText,
  parseVerifierOutput,
  pickVerifierRuntime,
  rememberVerifierFailure,
  verifierLoadPlan,
  verifierGenerationOptions,
  verifierMaxNewTokens,
  verifySegments,
} from './translatorVerifier.js'

const pair = {
  source: 'La messe commence à 10h30 à la Basilique.',
  translation: 'Msza zaczyna się o 10:30 w Bazylice.',
}

describe('buildVerifierMessages', () => {
  it('podaje źródło, przekład, nazwy języków i wyłącza myślenie Qwen3', () => {
    const messages = buildVerifierMessages(pair.source, pair.translation, 'fr', 'pl')

    expect(messages.map((m) => m.role)).toEqual(['system', 'user'])
    const user = messages[1]?.content ?? ''
    expect(user).toContain(pair.source)
    expect(user).toContain(pair.translation)
    expect(user).toContain('French')
    expect(user).toContain('Polish')
    expect(user.trimEnd().endsWith('/no_think')).toBe(true)
  })
})

describe('parseVerifierOutput', () => {
  it('ok=true → status ok', () => {
    expect(parseVerifierOutput('{"ok":true}', pair)).toEqual({ status: 'ok' })
  })

  it('usuwa pusty blok <think> i tekst wokół JSON', () => {
    const raw = '<think>\n\n</think>\n\nOdpowiedź: {"ok": true} koniec'
    expect(parseVerifierOutput(raw, pair)).toEqual({ status: 'ok' })
  })

  it('ok=false z poprawną poprawką → suspect z propozycją', () => {
    const raw = '{"ok":false,"fix":"Msza rozpoczyna się o 10:30 w bazylice."}'
    expect(parseVerifierOutput(raw, pair)).toEqual({
      status: 'suspect',
      suggestion: 'Msza rozpoczyna się o 10:30 w bazylice.',
    })
  })

  it('poprawka identyczna z przekładem → ok (model nic nie zmienił)', () => {
    const raw = JSON.stringify({ ok: false, fix: ` ${pair.translation} ` })
    expect(parseVerifierOutput(raw, pair)).toEqual({ status: 'ok' })
  })

  it('poprawka gubiąca liczbę ze źródła → suspect bez propozycji', () => {
    const raw = '{"ok":false,"fix":"Msza zaczyna się rano w Bazylice."}'
    expect(parseVerifierOutput(raw, pair)).toEqual({ status: 'suspect', suggestion: null })
  })

  it('poprawka za krótka lub za długa → suspect bez propozycji', () => {
    const short = '{"ok":false,"fix":"10 30"}'
    const long = JSON.stringify({ ok: false, fix: `${pair.translation} `.repeat(3) })
    expect(parseVerifierOutput(short, pair)).toEqual({ status: 'suspect', suggestion: null })
    expect(parseVerifierOutput(long, pair)).toEqual({ status: 'suspect', suggestion: null })
  })

  it('ok=false bez fix → suspect bez propozycji', () => {
    expect(parseVerifierOutput('{"ok":false}', pair)).toEqual({ status: 'suspect', suggestion: null })
  })

  it('nieczytelna odpowiedź → unchecked, nigdy wyjątek', () => {
    for (const raw of ['', 'nie wiem', '{"ok":"tak"}', '{ok:true', '<think>{"ok":true}', '[1,2]']) {
      expect(parseVerifierOutput(raw, pair)).toEqual({ status: 'unchecked' })
    }
  })

  it('właściwość: losowe wejście nigdy nie rzuca, a propozycja zawsze zachowuje liczby źródła', () => {
    let seed = 356
    const next = (): number => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31
      return seed / 2 ** 31
    }
    const alphabet = [
      '{',
      '}',
      '"ok"',
      ':',
      'true',
      'false',
      ',',
      '"fix"',
      '"',
      '10',
      '30',
      'Msza',
      ' ',
      '<think>',
      '</think>',
    ]
    for (let i = 0; i < 2000; i += 1) {
      const len = Math.floor(next() * 14)
      const raw = Array.from({ length: len }, () => alphabet[Math.floor(next() * alphabet.length)]).join('')
      const verdict = parseVerifierOutput(raw, pair)
      if (verdict.status === 'suspect' && verdict.suggestion) {
        expect(verdict.suggestion).toContain('10')
        expect(verdict.suggestion).toContain('30')
      }
    }
  })
})

describe('verifierMaxNewTokens', () => {
  it('rośnie z długością przekładu i ma górny limit', () => {
    expect(verifierMaxNewTokens('a'.repeat(40))).toBeLessThan(verifierMaxNewTokens('a'.repeat(400)))
    expect(verifierMaxNewTokens('a'.repeat(10_000))).toBe(512)
  })
})

describe('verifierGenerationOptions', () => {
  // Qwen3 0.6B ignoruje `/no_think` w treści i dekoder gubi `</think>` (token specjalny):
  // 72% fragmentów w book-eval wracało jako „unchecked”. Twarde wyłączenie w szablonie czatu.
  it('wyłącza myślenie w szablonie czatu i dekoduje zachłannie', () => {
    expect(verifierGenerationOptions(120)).toEqual({
      max_new_tokens: 120,
      do_sample: false,
      tokenizer_encode_kwargs: { enable_thinking: false },
    })
  })
})

describe('pickVerifierRuntime', () => {
  it('WebGPU → q4f16, CPU → q8', () => {
    expect(pickVerifierRuntime(true)).toEqual({ device: 'webgpu', dtype: 'q4f16' })
    expect(pickVerifierRuntime(false)).toEqual({ device: 'wasm', dtype: 'q8' })
  })

  it('model z licencją z allowlisty (Qwen3 0.6B ONNX)', () => {
    expect(VERIFIER_MODEL_ID).toBe('onnx-community/Qwen3-0.6B-ONNX')
  })
})

describe('verifySegments', () => {
  const pairs = [
    { source: 'Bonjour.', translation: 'Dzień dobry.' },
    { source: 'À 10h.', translation: 'O 10.' },
    { source: 'Merci.', translation: 'Dzięki.' },
  ]

  it('woła model po kolei, raportuje postęp i parsuje każdy werdykt', async () => {
    const replies = ['{"ok":true}', '{"ok":false,"fix":"O 10:00."}', 'bzdura']
    const calls: Array<{ user: string; maxNewTokens: number }> = []
    const progress: number[] = []

    const result = await verifySegments(pairs, {
      sourceLang: 'fr',
      targetLang: 'pl',
      generate: async (messages, maxNewTokens) => {
        calls.push({ user: messages[1]?.content ?? '', maxNewTokens })
        return replies[calls.length - 1] ?? ''
      },
      onProgress: (current) => progress.push(current),
    })

    expect(calls).toHaveLength(3)
    expect(calls[1]?.user).toContain('À 10h.')
    expect(calls[1]?.maxNewTokens).toBe(verifierMaxNewTokens('O 10.'))
    expect(progress).toEqual([1, 2, 3])
    expect(result).toEqual([
      { ...pairs[0], status: 'ok' },
      { ...pairs[1], status: 'suspect', suggestion: 'O 10:00.' },
      { ...pairs[2], status: 'unchecked' },
    ])
  })

  it('wyjątek modelu na jednym fragmencie → unchecked, reszta dalej', async () => {
    let call = 0
    const result = await verifySegments(pairs, {
      sourceLang: 'fr',
      targetLang: 'pl',
      generate: async () => {
        call += 1
        if (call === 2) throw new Error('OOM')
        return '{"ok":true}'
      },
    })

    expect(result.map((s) => s.status)).toEqual(['ok', 'unchecked', 'ok'])
  })
})

describe('extractGeneratedText', () => {
  it('wejście czatowe → treść ostatniej wiadomości asystenta', () => {
    const output = [
      {
        generated_text: [
          { role: 'user', content: 'q' },
          { role: 'assistant', content: '{"ok":true}' },
        ],
      },
    ]
    expect(extractGeneratedText(output)).toBe('{"ok":true}')
  })

  it('wejście tekstowe → string; śmieci → pusty tekst', () => {
    expect(extractGeneratedText({ generated_text: 'abc' })).toBe('abc')
    expect(extractGeneratedText(null)).toBe('')
    expect(extractGeneratedText([{ generated_text: [{ role: 'assistant' }] }])).toBe('')
  })
})

describe('parseVerifierOutput — liczby po OCR', () => {
  it('liczba ze źródła może być częścią dłuższej liczby w poprawce (OCR: 9h3O → 9:30)', () => {
    const ocrPair = { source: 'La messe commence à 9h3O.', translation: 'Msza zaczyna się o 9h3O.' }
    expect(parseVerifierOutput('{"ok":false,"fix":"Msza zaczyna się o 9:30."}', ocrPair)).toEqual({
      status: 'suspect',
      suggestion: 'Msza zaczyna się o 9:30.',
    })
  })
})

describe('buildVerifierMessages — nazwy wszystkich języków', () => {
  it('podaje modelowi angielskie nazwy języków spoza pierwotnej siódemki', () => {
    const [, user] = buildVerifierMessages('Dobrý den', 'Bom dia', 'cs', 'pt')
    expect(user?.content).toContain('Source (Czech):')
    expect(user?.content).toContain('Translation (Portuguese):')
  })
})

describe('review r1 — liczby i limit tokenów', () => {
  it('odrzuca propozycję, która zmienia godzinę (9h → 19:00)', () => {
    const pair = { source: 'Messe à 9h, départ à 14h.', translation: 'Msza o 9:00, wyjazd o 14:00.' }
    expect(parseVerifierOutput('{"ok":false,"fix":"Msza o 19:00, wyjazd o 14:00."}', pair)).toEqual({
      status: 'suspect',
      suggestion: null,
    })
  })

  it('limit tokenów wystarcza na pisma bez spacji (chiński: ~1 token na znak)', () => {
    const chinese = '朝圣者在大教堂前集合。'.repeat(30)
    expect(verifierMaxNewTokens(chinese)).toBeGreaterThanOrEqual(chinese.length)
    expect(verifierMaxNewTokens('Msza o 9:30.')).toBeLessThan(100)
  })
})

describe('verifierLoadPlan — kolejność wariantów modelu (review r1)', () => {
  const gpu = { device: 'webgpu', dtype: 'q4f16' }
  const cpu = { device: 'wasm', dtype: 'q8' }

  it('GPU z shader-f16: najpierw q4f16, w razie błędu ładowania q8 na WASM', () => {
    expect(verifierLoadPlan({ hasF16WebGpu: true, cachedDtypes: new Set(), allowDownload: true })).toEqual([
      gpu,
      cpu,
    ])
  })

  it('GPU bez shader-f16: tylko q8 na WASM (q4f16 nie wstanie)', () => {
    expect(verifierLoadPlan({ hasF16WebGpu: false, cachedDtypes: new Set(), allowDownload: true })).toEqual([
      cpu,
    ])
  })

  it('bez pobierania: tylko warianty z cache, pusta lista gdy nic nie pobrano', () => {
    expect(
      verifierLoadPlan({ hasF16WebGpu: true, cachedDtypes: new Set(['q8']), allowDownload: false }),
    ).toEqual([cpu])
    expect(verifierLoadPlan({ hasF16WebGpu: true, cachedDtypes: new Set(), allowDownload: false })).toEqual(
      [],
    )
  })
})

describe('review r2 — porównanie liczb', () => {
  it('liczba z odstępem tysięcy (1 500) pasuje do zapisu bez odstępu (1500)', () => {
    const pair = { source: 'Prix : 1 500 € par personne.', translation: 'Cena: 1 500 € za osoby.' }
    expect(parseVerifierOutput('{"ok":false,"fix":"Cena: 1500 € za osobę."}', pair)).toEqual({
      status: 'suspect',
      suggestion: 'Cena: 1500 € za osobę.',
    })
  })

  it('wzory chemiczne (CO2, H2O) nie są „poprawiane” jak błędy OCR', () => {
    const pair = { source: 'Émissions de CO2 et H2O.', translation: 'Emisje CO2 i H20.' }
    expect(parseVerifierOutput('{"ok":false,"fix":"Emisje CO2 i H2O."}', pair)).toEqual({
      status: 'suspect',
      suggestion: 'Emisje CO2 i H2O.',
    })
  })
})

describe('verifierLoadPlan — wariant, który już zawiódł (review r2)', () => {
  it('pomija dtype, którego ładowanie nie udało się wcześniej w tym workerze', () => {
    expect(
      verifierLoadPlan({
        hasF16WebGpu: true,
        cachedDtypes: new Set(['q4f16', 'q8']),
        allowDownload: false,
        failedDtypes: new Set(['q4f16']),
      }),
    ).toEqual([{ device: 'wasm', dtype: 'q8' }])
  })
})

describe('review r3 — liczby z separatorami i nawiasami', () => {
  it('„1 500” pasuje do „1,500” i „1.500” (separator tysięcy zależy od języka)', () => {
    const pair = { source: 'Prix : 1 500 € par personne.', translation: 'Price: 1 500 € per persons.' }
    for (const fix of ['Price: 1,500 € per person.', 'Preis: 1.500 € pro Person.']) {
      expect(parseVerifierOutput(JSON.stringify({ ok: false, fix }), pair)).toEqual({
        status: 'suspect',
        suggestion: fix,
      })
    }
  })

  it('błąd OCR w nawiasie „(9h3O)” jest poprawiany przed porównaniem liczb', () => {
    const pair = { source: 'Programme (Messe 9h3O).', translation: 'Program (Msza 9h3O).' }
    expect(parseVerifierOutput('{"ok":false,"fix":"Program (Msza 9:30)."}', pair)).toEqual({
      status: 'suspect',
      suggestion: 'Program (Msza 9:30).',
    })
  })
})

describe('rememberVerifierFailure — co jest trwałą awarią wariantu (review r3)', () => {
  it('przerwane pobieranie (wariantu nie było w cache) nie blokuje ponownej próby', () => {
    const failed = new Set<'q4f16' | 'q8'>()
    rememberVerifierFailure(failed, {
      dtype: 'q4f16',
      wasCached: false,
      error: new TypeError('Failed to fetch'),
    })
    expect(failed.size).toBe(0)
  })

  it('brak pliku offline to nie awaria wariantu', () => {
    const failed = new Set<'q4f16' | 'q8'>()
    rememberVerifierFailure(failed, { dtype: 'q8', wasCached: true, error: new Error('OFFLINE_NO_MODELS') })
    expect(failed.size).toBe(0)
  })

  it('wariant z cache, który nie wstał (np. sesja WebGPU), jest zapamiętany', () => {
    const failed = new Set<'q4f16' | 'q8'>()
    rememberVerifierFailure(failed, {
      dtype: 'q4f16',
      wasCached: true,
      error: new Error('WebGPU session failed'),
    })
    expect([...failed]).toEqual(['q4f16'])
  })
})
