/**
 * Testy macierzy kombinacji benchmarku (issue #598).
 * Schemat walidowany w kodzie, bez uruchamiania modeli.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadMatrix, validateMatrix } from '../eval/live-mass/matrix.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const matrixPath = path.join(here, '..', 'eval', 'live-mass', 'matrix.json')
const matrix = JSON.parse(readFileSync(matrixPath, 'utf8'))

test('matrix.json przechodzi walidację', () => {
  const result = validateMatrix(matrix)
  assert.equal(result.ok, true, result.errors.join('\n'))
})

test('loadMatrix zwraca macierz i akceptuje jawny plik', () => {
  const loaded = loadMatrix(matrixPath)
  assert.equal(loaded.version, 1)
  assert.ok(Array.isArray(loaded.stages))
})

test('wymagane etapy i warianty redukcji szumu', () => {
  const ids = matrix.stages.map((s) => s.id)
  for (const id of ['noiseReduction', 'vad', 'normalization', 'stt', 'mt', 'tts']) {
    assert.ok(ids.includes(id), `brak etapu ${id}`)
  }
  const noise = matrix.stages.find((s) => s.id === 'noiseReduction')
  assert.deepEqual(noise.variants.map((v) => v.id).sort(), ['deepfilternet3', 'gate-hpf', 'none', 'rnnoise'])
})

test('VAD ma wymagane silniki i długości paczek', () => {
  const vad = matrix.stages.find((s) => s.id === 'vad')
  const engines = new Set(vad.variants.map((v) => v.engine))
  for (const e of ['silero', 'webrtc', 'builtin']) assert.ok(engines.has(e), e)
  const packets = new Set(vad.variants.map((v) => v.packetMs))
  for (const p of [560, 1120, 2240]) assert.ok(packets.has(p), String(p))
  for (const v of vad.variants) {
    assert.equal(typeof v.silenceMs, 'number')
    assert.ok(v.silenceMs > 0)
  }
})

test('normalizacja ma wymagane warianty', () => {
  const norm = matrix.stages.find((s) => s.id === 'normalization')
  assert.deepEqual(norm.variants.map((v) => v.id).sort(), ['compressor', 'lufs', 'none'])
})

test('profile sprzętu zawierają wymagane nazwy i limity', () => {
  for (const name of ['gpu', 'cpu', 'mac', 'online-tani', 'online-najlepszy']) {
    const p = matrix.profiles[name]
    assert.ok(p, `brak profilu ${name}`)
    assert.equal(typeof p.maxE2eP95Ms, 'number')
  }
  assert.equal(
    matrix.profiles['online-tani'].maxCostPerHourUsd < matrix.profiles['online-najlepszy'].maxCostPerHourUsd,
    true,
  )
})

test('warianty zewnętrzne podają nazwę env, nie sekret', () => {
  const text = JSON.stringify(matrix)
  assert.equal(/sk-[A-Za-z0-9]{10,}/.test(text), false)
  assert.equal(/Bearer\s+[A-Za-z0-9._-]{10,}/.test(text), false)
  for (const stage of matrix.stages) {
    for (const v of stage.variants) {
      if (v.kind === 'external') {
        assert.equal(typeof v.env, 'string')
        assert.match(v.env, /^BENCH_[A-Z0-9_]+$/)
      }
      if (v.pathEnv) assert.match(v.pathEnv, /^(BENCH_|E:)/)
    }
  }
})

test('odrzuca brak profili / pustą macierz / zły pakiet VAD', () => {
  assert.equal(validateMatrix({}).ok, false)
  const badVad = structuredClone(matrix)
  badVad.stages.find((s) => s.id === 'vad').variants[0].packetMs = 123
  const r = validateMatrix(badVad)
  assert.equal(r.ok, false)
  assert.match(r.errors.join('\n'), /packetMs/)
})

test('profile mają wagi funkcji celu, a online-tani waży koszt', () => {
  for (const name of ['gpu', 'cpu', 'mac', 'online-tani', 'online-najlepszy']) {
    const w = matrix.profiles[name].weights
    assert.ok(w, `brak weights w profilu ${name}`)
    for (const k of ['wer', 'cer', 'chrf', 'glossary', 'p95', 'rtf', 'cost']) {
      assert.equal(typeof w[k], 'number', `${name}.weights.${k}`)
    }
  }
  assert.ok(matrix.profiles['online-tani'].weights.cost > 0.2)
  const bad = structuredClone(matrix)
  bad.profiles['online-tani'].weights.cost = -1
  const r = validateMatrix(bad)
  assert.equal(r.ok, false)
  assert.match(r.errors.join('\n'), /online-tani.*weights/)
})

test('odrzuca zewnętrzny wariant bez env', () => {
  const bad = structuredClone(matrix)
  bad.stages.find((s) => s.id === 'noiseReduction').variants.find((v) => v.id === 'rnnoise').env = ''
  const r = validateMatrix(bad)
  assert.equal(r.ok, false)
  assert.match(r.errors.join('\n'), /env/)
})
