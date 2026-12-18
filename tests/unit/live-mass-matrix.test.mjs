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

test('normalizacja ma wymagane warianty; kompresor jest zewnętrzny i planowany', () => {
  const norm = matrix.stages.find((s) => s.id === 'normalization')
  assert.deepEqual(norm.variants.map((v) => v.id).sort(), ['compressor', 'none', 'rms-agc'])
  const compressor = norm.variants.find((v) => v.id === 'compressor')
  assert.equal(compressor.kind, 'external')
  assert.match(compressor.label, /PLANOWANE/)
  assert.match(compressor.env, /^BENCH_[A-Z0-9_]+$/)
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

test('warianty z issue: whisper.cpp, online STT/MT/TTS i wymiar glosariusza', () => {
  const ids = (stageId) => matrix.stages.find((s) => s.id === stageId).variants.map((v) => v.id)
  const stt = ids('stt')
  assert.ok(stt.includes('whisper-large-v3-turbo'), 'whisper.cpp large-v3-turbo')
  assert.ok(
    stt.some((id) => id.startsWith('whisper-') && id !== 'whisper-large-v3-turbo'),
    'mniejszy whisper',
  )
  assert.ok(stt.includes('soniox-stt'), 'online Soniox')
  assert.ok(stt.includes('cloudflare-whisper'), 'online Cloudflare Whisper')
  assert.ok(ids('mt').includes('soniox-mt'), 'online Soniox MT')
  assert.ok(ids('mt').includes('openrouter'), 'online OpenRouter')
  assert.ok(ids('tts').includes('inworld-tts2'), 'online Inworld TTS-2')
  assert.deepEqual(ids('glossary').sort(), ['off', 'on'], 'wymiar glosariusza')
})

test('walidator: online wymaga keyEnv, profil musi mieć warianty swojego rodzaju i bazę', () => {
  const clone = () => structuredClone(matrix)
  // online bez keyEnv
  const noKey = clone()
  noKey.stages.find((s) => s.id === 'stt').variants.find((v) => v.kind === 'online').keyEnv = ''
  let r = validateMatrix(noKey)
  assert.equal(r.ok, false)
  assert.match(r.errors.join('\n'), /keyEnv/)
  // profil online bez żadnego wariantu online w etapie
  const noOnlineTts = clone()
  const tts = noOnlineTts.stages.find((s) => s.id === 'tts')
  tts.variants = tts.variants.filter((v) => v.kind !== 'online')
  r = validateMatrix(noOnlineTts)
  assert.equal(r.ok, false)
  assert.match(r.errors.join('\n'), /online-tani.*tts|tts.*online/)
  // baselineOnline z lokalnym wariantem
  const badOnlineBase = clone()
  badOnlineBase.baselineOnline.stt = 'nemotron-q8_0'
  r = validateMatrix(badOnlineBase)
  assert.equal(r.ok, false)
  assert.match(r.errors.join('\n'), /baselineOnline/)
  // brak baselineOnline przy profilach online
  const noOnlineBase = clone()
  delete noOnlineBase.baselineOnline
  r = validateMatrix(noOnlineBase)
  assert.equal(r.ok, false)
  assert.match(r.errors.join('\n'), /baselineOnline wymagany/)
  // nieznany rodzaj profilu
  const badKind = clone()
  badKind.profiles.gpu.kind = 'mobile'
  r = validateMatrix(badKind)
  assert.equal(r.ok, false)
  assert.match(r.errors.join('\n'), /kind/)
})

test('odrzuca zewnętrzny wariant bez env', () => {
  const bad = structuredClone(matrix)
  bad.stages.find((s) => s.id === 'noiseReduction').variants.find((v) => v.id === 'rnnoise').env = ''
  const r = validateMatrix(bad)
  assert.equal(r.ok, false)
  assert.match(r.errors.join('\n'), /env/)
})
