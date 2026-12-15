import { describe, expect, it } from 'vitest'
import { MATRIX_MODELS, MATRIX_PROFILES, modelMatrix } from './localModelMatrix.js'

// Macierz modeli asystenta (#463, #464): wynik z 2026-12-12 odtworzony bez pobierania wag.
describe('modelMatrix (#463)', () => {
  it('GPU (WebGPU f16): wszystkie trzy modele uruchamiają się najpierw na WebGPU', () => {
    const rows = modelMatrix({ backend: 'gpu' })
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      expect(row.outcome).toBe('run')
      expect(row.variants[0]).toMatch(/^webgpu:/)
      expect(row.ok).toBe(true)
    }
    const desktop = rows.filter((row) => row.profile === 'desktop-gpu-f16')
    expect(desktop.map((row) => [row.model, row.variants])).toEqual([
      ['small', ['webgpu:q4f16']],
      ['standard', ['webgpu:q4f16', 'wasm:q8']],
      ['medium', ['webgpu:q4', 'wasm:q4']],
    ])
  })

  it('WASM (--disable-gpu): standard i medium działają, small zatrzymuje guard (#460)', () => {
    const rows = modelMatrix({ backend: 'wasm' })
    for (const row of rows) expect(row.ok).toBe(true)
    const desktop = rows.filter((row) => row.profile === 'desktop-no-gpu')
    expect(desktop.map((row) => [row.model, row.outcome, row.variants])).toEqual([
      ['small', 'guard', []],
      ['standard', 'run', ['wasm:q8']],
      ['medium', 'run', ['wasm:q4']],
    ])
  })

  it('WebGPU bez shader-f16 zachowuje się jak WASM: small zablokowany', () => {
    const rows = modelMatrix({ backend: 'wasm' }).filter((row) => row.profile === 'gpu-without-f16')
    expect(rows.find((row) => row.model === 'small')?.outcome).toBe('guard')
    expect(rows.find((row) => row.model === 'standard')?.variants).toEqual(['wasm:q8'])
  })

  it('telefon z 3 GB RAM: medium ostrzega o pamięci, standard bez uwag (#462)', () => {
    const rows = modelMatrix({ backend: 'wasm' }).filter((row) => row.profile === 'phone-3gb-no-gpu')
    expect(rows.find((row) => row.model === 'medium')?.compatibility.reasons).toContain('low-memory')
    expect(rows.find((row) => row.model === 'standard')?.compatibility.level).toBe('ok')
  })

  it('filtr modelu i brak filtra backendu zwracają pełny zestaw profili', () => {
    const all = modelMatrix()
    expect(all).toHaveLength(MATRIX_PROFILES.length * MATRIX_MODELS.length)
    const onlyMedium = modelMatrix({ models: ['medium'] })
    expect(onlyMedium.every((row) => row.model === 'medium')).toBe(true)
    expect(onlyMedium).toHaveLength(MATRIX_PROFILES.length)
  })

  it('wiersz porównuje wynik z oczekiwaniem z ADR i oznacza rozbieżność', () => {
    const row = modelMatrix({ backend: 'gpu', models: ['small'] })[0]!
    expect(row).toMatchObject({ backend: 'gpu', model: 'small', expected: 'run', outcome: 'run', ok: true })
    expect(row.repo).toBe('onnx-community/Qwen3.5-0.8B-Text-ONNX')
  })
})
