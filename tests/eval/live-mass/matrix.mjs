/**
 * Macierz kombinacji benchmarku transmisji mszy (ADR-0108, issue #598).
 * Waliduje `matrix.json` (schemat w kodzie). Klucze/ścieżki tylko przez env.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

const REQUIRED_STAGES = ['noiseReduction', 'vad', 'normalization', 'stt', 'mt', 'tts']
const REQUIRED_NOISE = ['none', 'rnnoise', 'deepfilternet3', 'gate-hpf']
const REQUIRED_VAD_ENGINES = ['silero', 'webrtc', 'builtin']
const REQUIRED_PACKETS = [560, 1120, 2240]
const REQUIRED_NORMALIZATION = ['none', 'lufs', 'compressor']
const REQUIRED_PROFILES = ['gpu', 'cpu', 'mac', 'online-tani', 'online-najlepszy']
const WEIGHT_KEYS = ['wer', 'cer', 'chrf', 'glossary', 'p95', 'rtf', 'cost']
const ENV_RE = /^BENCH_[A-Z0-9_]+$/
const SECRET_RE = /(sk-[A-Za-z0-9]{10,}|Bearer\s+[A-Za-z0-9._-]{10,})/

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

function push(errors, ok, msg) {
  if (!ok) errors.push(msg)
}

export function validateMatrix(matrix) {
  const errors = []
  if (!isObject(matrix)) return { ok: false, errors: ['macierz musi być obiektem'] }

  push(errors, matrix.version === 1, 'version musi być 1')
  push(errors, isObject(matrix.baseline), 'baseline wymagany')
  push(errors, isObject(matrix.weights), 'weights wymagane')
  push(
    errors,
    isObject(matrix.elimination) &&
      Number.isInteger(matrix.elimination.keepTopN) &&
      matrix.elimination.keepTopN > 0,
    'elimination.keepTopN wymagane (> 0)',
  )
  push(errors, Array.isArray(matrix.stages) && matrix.stages.length > 0, 'stages wymagane')
  push(errors, isObject(matrix.profiles), 'profiles wymagane')

  const text = JSON.stringify(matrix)
  push(errors, !SECRET_RE.test(text), 'macierz nie może zawierać sekretów (tylko nazwy env)')

  const stages = Array.isArray(matrix.stages) ? matrix.stages : []
  const byId = new Map(stages.map((s) => [s?.id, s]))
  for (const id of REQUIRED_STAGES) push(errors, byId.has(id), `brak etapu ${id}`)

  for (const stage of stages) {
    if (!isObject(stage) || typeof stage.id !== 'string') {
      errors.push('etap musi mieć id')
      continue
    }
    if (!Array.isArray(stage.variants) || stage.variants.length === 0) {
      errors.push(`etap ${stage.id}: brak wariantów`)
      continue
    }
    const seen = new Set()
    for (const v of stage.variants) {
      if (!isObject(v) || typeof v.id !== 'string' || !v.id) {
        errors.push(`etap ${stage.id}: wariant bez id`)
        continue
      }
      push(errors, !seen.has(v.id), `etap ${stage.id}: duplikat wariantu ${v.id}`)
      seen.add(v.id)
      if (v.kind === 'external')
        push(
          errors,
          typeof v.env === 'string' && ENV_RE.test(v.env),
          `etap ${stage.id}/${v.id}: external wymaga env BENCH_*`,
        )
      if (v.pathEnv !== undefined)
        push(
          errors,
          typeof v.pathEnv === 'string' && ENV_RE.test(v.pathEnv),
          `etap ${stage.id}/${v.id}: pathEnv musi być BENCH_*`,
        )
      if (v.codecPathEnv !== undefined)
        push(
          errors,
          typeof v.codecPathEnv === 'string' && ENV_RE.test(v.codecPathEnv),
          `etap ${stage.id}/${v.id}: codecPathEnv musi być BENCH_*`,
        )
    }
  }

  const noise = byId.get('noiseReduction')
  if (noise?.variants) {
    const ids = noise.variants.map((v) => v.id).sort()
    push(
      errors,
      JSON.stringify(ids) === JSON.stringify([...REQUIRED_NOISE].sort()),
      `noiseReduction: wymagane warianty ${REQUIRED_NOISE.join(', ')}`,
    )
  }

  const vad = byId.get('vad')
  if (vad?.variants) {
    const engines = new Set()
    const packets = new Set()
    for (const v of vad.variants) {
      if (typeof v.engine === 'string') engines.add(v.engine)
      if (typeof v.packetMs === 'number') packets.add(v.packetMs)
      push(
        errors,
        REQUIRED_VAD_ENGINES.includes(v.engine),
        `vad/${v.id}: engine spoza ${REQUIRED_VAD_ENGINES.join(',')}`,
      )
      push(
        errors,
        REQUIRED_PACKETS.includes(v.packetMs),
        `vad/${v.id}: packetMs musi być jednym z ${REQUIRED_PACKETS.join(',')}`,
      )
      push(errors, typeof v.silenceMs === 'number' && v.silenceMs > 0, `vad/${v.id}: silenceMs > 0 wymagane`)
      push(errors, typeof v.threshold === 'number', `vad/${v.id}: threshold wymagany`)
    }
    for (const e of REQUIRED_VAD_ENGINES) push(errors, engines.has(e), `vad: brak silnika ${e}`)
    for (const p of REQUIRED_PACKETS) push(errors, packets.has(p), `vad: brak packetMs ${p}`)
  }

  const norm = byId.get('normalization')
  if (norm?.variants) {
    const ids = norm.variants.map((v) => v.id).sort()
    push(
      errors,
      JSON.stringify(ids) === JSON.stringify([...REQUIRED_NORMALIZATION].sort()),
      `normalization: wymagane warianty ${REQUIRED_NORMALIZATION.join(', ')}`,
    )
  }

  const profiles = isObject(matrix.profiles) ? matrix.profiles : {}
  for (const name of REQUIRED_PROFILES) {
    const p = profiles[name]
    push(errors, isObject(p), `brak profilu ${name}`)
    if (!isObject(p)) continue
    push(
      errors,
      typeof p.maxE2eP95Ms === 'number' && p.maxE2eP95Ms > 0,
      `profil ${name}: maxE2eP95Ms wymagane`,
    )
    push(errors, isObject(p.weights), `profil ${name}: weights wymagane`)
    if (isObject(p.weights))
      for (const k of WEIGHT_KEYS)
        push(
          errors,
          typeof p.weights[k] === 'number' && p.weights[k] >= 0,
          `profil ${name}: weights.${k} musi być liczbą >= 0`,
        )
  }
  if (isObject(profiles['online-tani']) && isObject(profiles['online-najlepszy'])) {
    push(
      errors,
      profiles['online-tani'].maxCostPerHourUsd < profiles['online-najlepszy'].maxCostPerHourUsd,
      'online-tani musi mieć niższy limit kosztu niż online-najlepszy',
    )
  }

  if (isObject(matrix.baseline) && stages.length > 0) {
    for (const stage of stages) {
      const base = matrix.baseline[stage.id]
      if (base === undefined) {
        errors.push(`baseline: brak klucza ${stage.id}`)
        continue
      }
      const known = new Set((stage.variants ?? []).map((v) => v.id))
      push(errors, known.has(base), `baseline.${stage.id}: nieznany wariant ${base}`)
    }
  }

  if (isObject(matrix.weights)) {
    for (const k of ['wer', 'cer', 'chrf', 'glossary', 'p95', 'rtf', 'cost']) {
      push(errors, typeof matrix.weights[k] === 'number', `weights.${k} musi być liczbą`)
    }
  }

  return { ok: errors.length === 0, errors }
}

export function loadMatrix(file = path.join(here, 'matrix.json')) {
  const matrix = JSON.parse(readFileSync(file, 'utf8'))
  const { ok, errors } = validateMatrix(matrix)
  if (!ok) throw new Error(`Niepoprawna matrix.json:\n${errors.join('\n')}`)
  return matrix
}
