import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import * as lighthouseReport from '../lighthouse/report.mjs'

const REPORT_SCRIPT = fileURLToPath(new URL('../lighthouse/report.mjs', import.meta.url))
const DAY_MS = 24 * 60 * 60 * 1000
const ENTRY_JS = "console.log('entry')\n".repeat(20)
const BOOTSTRAP_JS = "console.log('bootstrap')\n".repeat(20)

const runReport = ({ currentLcpMs = 1300, measuredAt = new Date().toISOString() } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'ordynariat-lighthouse-'))
  try {
    const distDir = join(dir, 'dist')
    mkdirSync(join(distDir, '.vite'), { recursive: true })
    mkdirSync(join(distDir, 'assets'), { recursive: true })
    writeFileSync(join(distDir, 'assets', 'index.js'), ENTRY_JS)
    writeFileSync(join(distDir, 'assets', 'bootstrap.js'), BOOTSTRAP_JS)
    writeFileSync(
      join(distDir, '.vite', 'manifest.json'),
      JSON.stringify({
        'index.html': {
          file: 'assets/index.js',
          isEntry: true,
          dynamicImports: ['bootstrap'],
        },
        bootstrap: { file: 'assets/bootstrap.js' },
      }),
    )

    const reportPath = join(dir, 'report.json')
    const baselinePath = join(dir, 'baseline.json')
    writeFileSync(
      reportPath,
      JSON.stringify({
        requestedUrl: 'http://localhost:4173/plan',
        finalDisplayedUrl: 'http://localhost:4173/plan',
        audits: {
          'largest-contentful-paint': { numericValue: currentLcpMs },
          'cumulative-layout-shift': { numericValue: 0.01 },
          'total-blocking-time': { numericValue: 70 },
          'resource-summary:script:size': { numericValue: 999999 },
        },
      }),
    )
    writeFileSync(
      baselinePath,
      JSON.stringify({
        routes: {
          '/plan': {
            lcpMs: 1300,
            cls: 0.009,
            tbtMs: 67,
            startJsKb: 203.2,
            measuredAt,
          },
        },
      }),
    )

    return {
      result: spawnSync(process.execPath, [REPORT_SCRIPT, reportPath, baselinePath, distDir], {
        encoding: 'utf8',
      }),
      expectedStartJsKb: (gzipSync(ENTRY_JS).length + gzipSync(BOOTSTRAP_JS).length) / 1024,
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('LCP +20% poniżej twardego budżetu kończy raport kodem 1', () => {
  const { result } = runReport({ currentLcpMs: 1560 })
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /REGRESJA: LCP/)
})

test('LCP +5% kończy raport kodem 0', () => {
  const { result } = runReport({ currentLcpMs: 1365 })
  assert.equal(result.status, 0, result.stderr)
})

test('baseline zachowuje ważność przez 90 dni', () => {
  const now = new Date('2026-12-15T00:00:00.000Z')
  const measuredAt = new Date(now.getTime() - 90 * DAY_MS).toISOString()
  assert.equal(lighthouseReport.isBaselineFresh({ measuredAt }, now), true)
  assert.equal(
    lighthouseReport.isBaselineFresh(
      { measuredAt: new Date(now.getTime() - 90 * DAY_MS - 1).toISOString() },
      now,
    ),
    false,
  )
})

test('baseline starszy niż 90 dni kończy raport kodem 1', () => {
  const { result } = runReport({ measuredAt: new Date(Date.now() - 91 * DAY_MS).toISOString() })
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /90 dni/)
})

test('raport pokazuje Start JS gzip z manifestu, nie sumę transferu skryptów', () => {
  const { result, expectedStartJsKb } = runReport()
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, new RegExp(`Start JS \\(gzip, kB\\)\\s+${expectedStartJsKb.toFixed(1)}`))
  assert.doesNotMatch(result.stdout, /initial JS|999999|976\.6/)
})
