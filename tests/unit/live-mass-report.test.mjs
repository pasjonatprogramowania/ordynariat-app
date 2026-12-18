/**
 * Testy generatora raportu benchmarku (issue #596, część D).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  averageScores,
  parseScoresCsv,
  parseScoresJson,
  renderReport,
  updateReportText,
} from '../eval/live-mass/report.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const script = path.join(here, '..', 'eval', 'live-mass', 'report.mjs')

const results = [
  {
    profile: 'gpu',
    date: '2026-12-18T10:00:00.000Z',
    hardware: { cpu: 'Test CPU', threads: 16, ramGiB: 32, platform: 'win32' },
    models: { asr: 'models/nemotron-q8_0.gguf', mt: 'models/hymt2-1.8b-q8_0.gguf' },
    files: [
      {
        file: 'synthetic-reading_fr.16k.wav',
        werVsReference: 0.12,
        cerVsReference: 0.05,
        chrfVsReference: 0.42,
        glossaryAccuracy: 0.9,
        asrRtf: 0.35,
        mtRtf: 0.2,
        ttsRtf: 0.4,
        p50: { e2eMs: 7000 },
        p95: { e2eMs: 8000 },
      },
    ],
  },
]

const scoresCsv = [
  'date,profile,item,model,translation_score,tts_score,reviewer,notes',
  '2026-12-18,local-gpu,synthetic-reading_fr.16k.wav,Hy-MT2,4,3,anna,"ok, brzmi dobrze"',
  '2026-12-18,local-gpu,synthetic-reading_fr.16k.wav,Hy-MT2,5,4,bartek,',
].join('\n')

test('CSV ocen 1–5 z cudzysłowami i średnie', () => {
  const scores = parseScoresCsv(scoresCsv)
  assert.equal(scores.length, 2)
  assert.equal(scores[0].notes, 'ok, brzmi dobrze')
  assert.equal(scores[0].translation_score, 4)
  const avg = averageScores(scores, 'local-gpu', 'synthetic-reading_fr.16k.wav')
  assert.deepEqual(avg, { translation: 4.5, tts: 3.5, count: 2 })
})

test('oceny z JSON', () => {
  const scores = parseScoresJson(
    JSON.stringify([{ profile: 'local-gpu', item: '', translation_score: 3, tts_score: 5 }]),
  )
  assert.deepEqual(averageScores(scores, 'local-gpu', 'cokolwiek'), {
    translation: 3,
    tts: 5,
    count: 1,
  })
})

test('WER z fallbacku Whisper oznaczony gwiazdką i legendą', () => {
  const whisperOnly = [
    {
      profile: 'gpu',
      date: '2026-12-18T10:00:00.000Z',
      hardware: {},
      models: {},
      files: [{ file: 'a.wav', werVsWhisperLargeTurbo: 0.2, p50: {}, p95: {} }],
    },
  ]
  const section = renderReport({ results: whisperOnly, scores: [], date: '2026-12-18' })
  assert.match(section, /0\.200\*/)
  assert.match(section, /zgodność z Whisper large-v3-turbo, nie jakość/)
})

test('tabela markdown zawiera wymagane kolumny i wartości', () => {
  const section = renderReport({
    results,
    scores: parseScoresCsv(scoresCsv),
    date: '2026-12-18',
  })
  assert.match(section, /^<!-- bench:start -->/)
  assert.match(section, /<!-- bench:end -->\s*$/)
  assert.match(
    section,
    /\| Data \| Profil \| Plik \| Sprzęt \| Modele \| WER \| CER \| chrF\+\+ \| Glosariusz \| p50 \| p95 \| RTF \(ASR\/MT\/TTS\) \| Oceny 1–5 \|/,
  )
  const row = section.split('\n').find((line) => line.includes('synthetic-reading_fr.16k.wav'))
  assert.ok(row, section)
  for (const piece of [
    '2026-12-18',
    'local-gpu',
    'Test CPU',
    '16',
    'nemotron-q8_0.gguf',
    '0.120',
    '0.050',
    '0.420',
    '0.900',
    '7.0 s',
    '8.0 s',
    '0.35 / 0.20 / 0.40',
    '4.5 / 3.5',
  ])
    assert.ok(row.includes(piece), `${piece} w: ${row}`)
})

test('aktualizacja między znacznikami zachowuje resztę dokumentu', () => {
  const old = '# Raport\n\nwstęp\n<!-- bench:start -->\nstare\n<!-- bench:end -->\nkoniec\n'
  const next = updateReportText(old, '<!-- bench:start -->\nnowe\n<!-- bench:end -->\n')
  assert.equal(next, '# Raport\n\nwstęp\n<!-- bench:start -->\nnowe\n<!-- bench:end -->\nkoniec\n')
  assert.throws(() => updateReportText('brak znaczników', 'x'), /bench:start/)
})

test('CLI aktualizuje plik raportu z danych przykładowych', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'bench-report-'))
  try {
    writeFileSync(path.join(dir, 'local-gpu.json'), JSON.stringify(results[0]))
    writeFileSync(path.join(dir, 'scores.csv'), scoresCsv)
    const report = path.join(dir, 'report.md')
    writeFileSync(report, '# Raport\n<!-- bench:start -->\n<!-- bench:end -->\n')
    const run = spawnSync(process.execPath, [script], {
      env: {
        ...process.env,
        BENCH_OUT: dir,
        BENCH_SCORES: path.join(dir, 'scores.csv'),
        REPORT_PATH: report,
      },
    })
    assert.equal(run.status, 0, String(run.stderr))
    const text = readFileSync(report, 'utf8')
    assert.match(text, /synthetic-reading_fr\.16k\.wav/)
    assert.match(text, /4\.5 \/ 3\.5/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
