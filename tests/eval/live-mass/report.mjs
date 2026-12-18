/**
 * Raport benchmarku transmisji mszy (issue #596, część D).
 *
 * Czyta wyniki JSON z `BENCH_OUT` (`local-gpu.json`, `local-cpu.json`, `online.json`),
 * oceny człowieka 1–5 z `BENCH_SCORES` (CSV lub JSON) i aktualizuje sekcję między
 * znacznikami `<!-- bench:start -->` / `<!-- bench:end -->` w raporcie markdown.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const RESULT_FILES = ['local-gpu.json', 'local-cpu.json', 'online.json']

function splitCsvLine(line) {
  const cells = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cell += '"'
        i += 1
      } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      cells.push(cell)
      cell = ''
    } else cell += ch
  }
  cells.push(cell)
  return cells
}

const toNumber = (value) => {
  if (value === '' || value === null || value === undefined) return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function normalizeScore(row) {
  return {
    ...row,
    translation_score: toNumber(row.translation_score),
    tts_score: toNumber(row.tts_score),
  }
}

/** Parsuje CSV ocen 1–5 (`scores-template.csv`). */
export function parseScoresCsv(text) {
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0)
  if (lines.length === 0) return []
  const header = splitCsvLine(lines[0]).map((h) => h.trim())
  return lines.slice(1).map((line) => {
    const cells = splitCsvLine(line)
    const row = Object.fromEntries(header.map((name, i) => [name, (cells[i] ?? '').trim()]))
    return normalizeScore(row)
  })
}

/** Parsuje JSON z listą ocen 1–5. */
export function parseScoresJson(text) {
  const parsed = JSON.parse(text)
  return Array.isArray(parsed) ? parsed.map(normalizeScore) : []
}

/** Czyta oceny z pliku CSV albo JSON. */
export function loadScores(file) {
  if (!file || !existsSync(file)) return []
  const text = readFileSync(file, 'utf8')
  return file.toLowerCase().endsWith('.json') ? parseScoresJson(text) : parseScoresCsv(text)
}

/** Średnie oceny 1–5 dla profilu i (jeśli są) pozycji; `null` gdy brak ocen. */
export function averageScores(scores, profile, item = '') {
  const matching = scores.filter((s) => s.profile === profile)
  const byItem = item ? matching.filter((s) => !s.item || s.item === item) : matching
  const pool = byItem.length > 0 ? byItem : matching
  const mean = (key) => {
    const values = pool.map((s) => s[key]).filter(Number.isFinite)
    return values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null
  }
  const translation = mean('translation_score')
  const tts = mean('tts_score')
  return translation === null && tts === null ? null : { translation, tts, count: pool.length }
}

const cell = (value) =>
  String(value ?? '—')
    .replace(/\|/g, '\\|')
    .replace(/\s+/g, ' ')
    .trim() || '—'
const fmtRatio = (value) => (Number.isFinite(value) ? value.toFixed(3) : '—')
const fmtSeconds = (ms) => (Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)} s` : '—')
const fmtRtf = (value) => (Number.isFinite(value) ? value.toFixed(2) : '—')
const fmtScore = (value) => (Number.isFinite(value) ? value.toFixed(1) : '—')

function profileName(result) {
  if (result.profile === 'gpu' || result.profile === 'cpu') return `local-${result.profile}`
  return result.profile ?? 'online'
}

function formatHardware(hardware) {
  if (!hardware) return '—'
  if (typeof hardware === 'string') return hardware
  const parts = [
    hardware.cpu,
    hardware.threads ? `${hardware.threads} wątków` : null,
    hardware.ramGiB ? `${hardware.ramGiB} GB RAM` : null,
    hardware.platform,
  ]
  return parts.filter(Boolean).join(', ') || '—'
}

function formatModels(models) {
  if (!models) return '—'
  if (typeof models === 'string') return models
  if (Array.isArray(models)) return models.join(', ')
  return Object.values(models)
    .flatMap((value) => (Array.isArray(value) ? value : [value]))
    .filter((value) => typeof value === 'string' && value.length > 0)
    .map((value) => path.basename(value))
    .join(', ')
}

/** Generuje sekcję markdown z tabelą (wraz ze znacznikami bench). */
export function renderReport({ results, scores = [], date = new Date().toISOString().slice(0, 10) }) {
  const lines = [
    '<!-- bench:start -->',
    `## Wyniki automatyczne (${date})`,
    '',
    '| Data | Profil | Plik | Sprzęt | Modele | WER | CER | chrF++ | Glosariusz | p50 | p95 | RTF (ASR/MT/TTS) | Oceny 1–5 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ]
  let hasWhisperFallback = false
  for (const result of results) {
    const profile = profileName(result)
    const hardware = formatHardware(result.hardware)
    const models = formatModels(result.models)
    const resultDate = (result.date ?? date).slice(0, 10)
    for (const entry of result.files ?? []) {
      const avg = averageScores(scores, profile, entry.file)
      const ratings = avg ? `${fmtScore(avg.translation)} / ${fmtScore(avg.tts)}` : '—'
      const rtf = [entry.asrRtf, entry.mtRtf, entry.ttsRtf].map(fmtRtf).join(' / ')
      const whisperFallback = entry.werVsReference == null && Number.isFinite(entry.werVsWhisperLargeTurbo)
      if (whisperFallback) hasWhisperFallback = true
      const wer =
        fmtRatio(entry.werVsReference ?? entry.werVsWhisperLargeTurbo) + (whisperFallback ? '*' : '')
      lines.push(
        `| ${cell(resultDate)} | ${cell(profile)} | ${cell(entry.file)} | ${cell(hardware)} | ${cell(models)} | ${wer} | ${fmtRatio(entry.cerVsReference)} | ${fmtRatio(entry.chrfVsReference)} | ${fmtRatio(entry.glossaryAccuracy)} | ${fmtSeconds(entry.p50?.e2eMs)} | ${fmtSeconds(entry.p95?.e2eMs)} | ${rtf} | ${ratings} |`,
      )
    }
  }
  if (hasWhisperFallback)
    lines.push('', '\\* WER oznaczony `*` = zgodność z Whisper large-v3-turbo, nie jakość.')
  lines.push('<!-- bench:end -->', '')
  return lines.join('\n')
}

/** Podmienia treść między znacznikami `<!-- bench:start -->` i `<!-- bench:end -->`. */
export function updateReportText(markdown, section) {
  const start = markdown.indexOf('<!-- bench:start -->')
  const end = markdown.indexOf('<!-- bench:end -->')
  if (start < 0 || end < 0 || end < start)
    throw new Error('Brak znaczników <!-- bench:start --> / <!-- bench:end -->')
  const trimmed = section.trimEnd()
  const body = trimmed.endsWith('\n') ? trimmed : `${trimmed}\n`
  return (
    markdown.slice(0, start) + body + markdown.slice(end + '<!-- bench:end -->'.length).replace(/^\r?\n/, '')
  )
}

export function loadResults(outDir) {
  const results = []
  for (const name of RESULT_FILES) {
    const file = path.join(outDir, name)
    if (!existsSync(file)) continue
    const result = JSON.parse(readFileSync(file, 'utf8'))
    results.push({ ...result, profile: name.replace(/\.json$/, '') })
  }
  return results
}

function fmtMetric(value) {
  return Number.isFinite(value) ? value.toFixed(3) : '—'
}

function fmtMs(value) {
  return Number.isFinite(value) ? `${Math.round(value)}` : '—'
}

function comboLabel(combo) {
  if (!combo || typeof combo !== 'object') return '—'
  return Object.entries(combo)
    .map(([k, v]) => `${k}=${v}`)
    .join(', ')
}

/** Renderuje raport macierzy (eliminacja + finaliści + zwycięzcy per profil). */
export function renderMatrixReport({ reports, date = new Date().toISOString().slice(0, 10) }) {
  const lines = ['<!-- matrix:start -->', `## Wyniki macierzy (${date})`, '']
  if (!reports || reports.length === 0) {
    lines.push('_Brak wyników. Uruchom matrix-runner z `BENCH_OUT`._', '<!-- matrix:end -->', '')
    return lines.join('\n')
  }
  for (const report of reports) {
    lines.push(`### Profil: ${cell(report.profile ?? 'nieznany')}`, '')
    lines.push('#### Eliminacja etapami', '')
    lines.push('| Etap | Top N | Zachowane | Odrzucone | Ranking (wariant: wynik, status) |')
    lines.push('| --- | ---: | --- | --- | --- |')
    for (const step of report.elimination ?? []) {
      const ranked = (step.ranked ?? [])
        .map(
          (r) =>
            `${r.variant}: ${fmtMetric(r.score)} ${r.ok ? 'OK' : `ODRZUCONY (${(r.violations ?? []).join('; ') || 'ograniczenia'})`}`,
        )
        .join('<br>')
      lines.push(
        `| ${cell(step.stageId)} | ${step.keepTopN ?? '—'} | ${cell((step.kept ?? []).join(', '))} | ${cell((step.rejected ?? []).join(', ') || '—')} | ${ranked || '—'} |`,
      )
    }
    lines.push('', '#### Finaliści (pełna siatka)', '')
    lines.push(
      '| Kombinacja | Wynik | OK | WER | CER | chrF++ | Glosariusz | p95 e2e (ms) | RTF ASR/MT/TTS | Koszt/h |',
    )
    lines.push('| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: |')
    for (const f of report.finalists ?? []) {
      const m = f.metrics ?? {}
      const rtf = [m.asrRtf, m.mtRtf, m.ttsRtf].map(fmtMetric).join(' / ')
      lines.push(
        `| ${cell(comboLabel(f.combo))} | ${fmtMetric(f.score)} | ${f.ok ? 'tak' : 'nie'} | ${fmtMetric(m.wer)} | ${fmtMetric(m.cer)} | ${fmtMetric(m.chrf)} | ${fmtMetric(m.glossaryAccuracy)} | ${fmtMs(m.p95E2eMs)} | ${rtf} | ${fmtMetric(m.costPerHourUsd)} |`,
      )
    }
    lines.push('', '#### Front Pareto (jakość↑, p95↓, koszt↓)', '')
    if ((report.front ?? []).length === 0) {
      lines.push('_Brak frontu w raporcie._')
    } else {
      lines.push('| Kombinacja | Wynik | OK | WER | p95 e2e (ms) | Koszt/h |')
      lines.push('| --- | ---: | --- | ---: | ---: | ---: |')
      for (const f of report.front) {
        const m = f.metrics ?? {}
        lines.push(
          `| ${cell(comboLabel(f.combo))} | ${fmtMetric(f.score)} | ${f.ok ? 'tak' : 'nie'} | ${fmtMetric(m.wer)} | ${fmtMs(m.p95E2eMs)} | ${fmtMetric(m.costPerHourUsd)} |`,
        )
      }
    }
    const w = report.winner
    if (w) {
      lines.push(
        '',
        `**Zwycięzca (${cell(report.profile ?? '')}):** ${cell(comboLabel(w.combo))} (wynik ${fmtMetric(w.score)}, ${w.ok ? 'spełnia ograniczenia' : 'brak kandydata w ograniczeniach'})`,
        '',
      )
    }
  }
  lines.push('<!-- matrix:end -->', '')
  return lines.join('\n')
}

/** Podmienia treść między znacznikami `<!-- matrix:start -->` i `<!-- matrix:end -->`. */
export function updateMatrixReportText(markdown, section) {
  const start = markdown.indexOf('<!-- matrix:start -->')
  const end = markdown.indexOf('<!-- matrix:end -->')
  if (start < 0 || end < 0 || end < start)
    throw new Error('Brak znaczników <!-- matrix:start --> / <!-- matrix:end -->')
  const trimmed = section.trimEnd()
  const body = trimmed.endsWith('\n') ? trimmed : `${trimmed}\n`
  return (
    markdown.slice(0, start) + body + markdown.slice(end + '<!-- matrix:end -->'.length).replace(/^\r?\n/, '')
  )
}

function loadMatrixReports(outDir) {
  if (!existsSync(outDir)) return []
  return readdirSync(outDir)
    .filter((name) => /^matrix-.*-report\.json$/.test(name))
    .sort()
    .map((name) => JSON.parse(readFileSync(path.join(outDir, name), 'utf8')))
}

function main() {
  const outDir = process.env.BENCH_OUT ?? process.argv[2]
  if (!outDir) {
    console.error('Ustaw BENCH_OUT lub podaj katalog z wynikami jako argument')
    process.exit(1)
  }
  const results = loadResults(outDir)
  const matrixReports = loadMatrixReports(outDir)
  if (results.length === 0 && matrixReports.length === 0) {
    console.error(`Brak wyników JSON w ${outDir}`)
    process.exit(1)
  }
  if (results.length > 0) {
    const scoreFile = process.env.BENCH_SCORES ?? path.join(here, 'scores.csv')
    const scores = loadScores(scoreFile)
    const reportPath =
      process.env.REPORT_PATH ?? path.resolve(here, '../../../docs/benchmarks/live-mass-broadcast.md')
    const current = readFileSync(reportPath, 'utf8')
    const updated = updateReportText(current, renderReport({ results, scores }))
    writeFileSync(reportPath, updated)
    console.log(`Raport zaktualizowany: ${path.relative(process.cwd(), reportPath)}`)
  }
  if (matrixReports.length > 0) {
    const matrixPath =
      process.env.MATRIX_REPORT_PATH ?? path.resolve(here, '../../../docs/benchmarks/live-mass-matrix.md')
    if (existsSync(matrixPath)) {
      const current = readFileSync(matrixPath, 'utf8')
      const updated = updateMatrixReportText(current, renderMatrixReport({ reports: matrixReports }))
      writeFileSync(matrixPath, updated)
      console.log(`Raport macierzy zaktualizowany: ${path.relative(process.cwd(), matrixPath)}`)
    }
  }
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main()
