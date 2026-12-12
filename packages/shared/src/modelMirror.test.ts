import { describe, expect, it } from 'vitest'
import { pickModelSource, toMirrorUrl } from './modelMirror'

describe('lustro modeli (ADR-0081)', () => {
  const mirror = 'https://pielgrzym.example.org/models'

  it('adres pliku z Hugging Face (gałąź main) trafia pod /models/<repo>/<plik>', () => {
    expect(
      toMirrorUrl(
        'https://huggingface.co/onnx-community/Qwen3-0.6B-ONNX/resolve/main/onnx/model_q4f16.onnx',
        mirror,
      ),
    ).toBe(`${mirror}/onnx-community/Qwen3-0.6B-ONNX/onnx/model_q4f16.onnx`)
    expect(
      toMirrorUrl('https://huggingface.co/Xenova/m2m100_418M/resolve/main/config.json', `${mirror}/`),
    ).toBe(`${mirror}/Xenova/m2m100_418M/config.json`)
  })

  it('inna rewizja (tag modelu OCR) ma własny katalog <repo>@<rewizja>', () => {
    expect(
      toMirrorUrl('https://huggingface.co/llamaindex/OCRia-nano-1/resolve/v1.0.0/rec_latin.onnx', mirror),
    ).toBe(`${mirror}/llamaindex/OCRia-nano-1@v1.0.0/rec_latin.onnx`)
  })

  it('inne adresy (inna domena, podszywanie) nie idą do lustra', () => {
    expect(
      toMirrorUrl('https://huggingface.co.evil.com/org/repo/resolve/main/config.json', mirror),
    ).toBeNull()
    expect(toMirrorUrl('https://us.aws.cdn.hf.co/xet-bridge-us/abc', mirror)).toBeNull()
    expect(toMirrorUrl('http://huggingface.co/org/repo/resolve/main/config.json', mirror)).toBeNull()
    expect(toMirrorUrl('https://huggingface.co/org/repo/resolve/main/../../etc/passwd', mirror)).toBeNull()
    expect(toMirrorUrl('nie-adres', mirror)).toBeNull()
  })

  it('wygrywa szybsze działające źródło', () => {
    expect(
      pickModelSource(
        [
          { source: 'mirror', ok: true, ms: 900 },
          { source: 'hf', ok: true, ms: 300 },
        ],
        'Europe/Warsaw',
      ),
    ).toBe('hf')
    expect(
      pickModelSource(
        [
          { source: 'mirror', ok: true, ms: 200 },
          { source: 'hf', ok: true, ms: 800 },
        ],
        'America/New_York',
      ),
    ).toBe('mirror')
  })

  it('niedziałające lustro → Hugging Face; nic nie działa → Hugging Face', () => {
    expect(
      pickModelSource(
        [
          { source: 'mirror', ok: false, ms: 50 },
          { source: 'hf', ok: true, ms: 900 },
        ],
        'Europe/Warsaw',
      ),
    ).toBe('hf')
    expect(
      pickModelSource(
        [
          { source: 'mirror', ok: false, ms: 0 },
          { source: 'hf', ok: false, ms: 0 },
        ],
        'Europe/Warsaw',
      ),
    ).toBe('hf')
  })

  it('remis (różnica < 20 %): lokalizacja w Europie wybiera lustro, poza Europą Hugging Face', () => {
    const tie = [
      { source: 'mirror' as const, ok: true, ms: 550 },
      { source: 'hf' as const, ok: true, ms: 500 },
    ]
    expect(pickModelSource(tie, 'Europe/Warsaw')).toBe('mirror')
    expect(pickModelSource(tie, 'Asia/Tokyo')).toBe('hf')
  })
})
