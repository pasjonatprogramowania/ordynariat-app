import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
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

const writeEnvironment = (dir, measuredAt = new Date().toISOString(), baselineLcpMs = 1300) => {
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

  const baselinePath = join(dir, 'baseline.json')
  writeFileSync(
    baselinePath,
    JSON.stringify({
      routes: {
        '/plan': {
          lcpMs: baselineLcpMs,
          cls: 0.009,
          tbtMs: 67,
          startJsKb: 203.2,
          measuredAt,
        },
      },
    }),
  )
  return { distDir, baselinePath }
}

const lhrPayload = (lcpMs) => ({
  requestedUrl: 'http://localhost:4173/plan',
  finalDisplayedUrl: 'http://localhost:4173/plan',
  audits: {
    'largest-contentful-paint': { numericValue: lcpMs },
    'cumulative-layout-shift': { numericValue: 0.01 },
    'total-blocking-time': { numericValue: 70 },
    'resource-summary:script:size': { numericValue: 999999 },
  },
})

const writeRuns = (dir, lcps) => {
  const baseSeconds = Date.now() / 1000
  return lcps.map((lcpMs, index) => {
    const path = join(dir, `lhr-${index + 1}.json`)
    writeFileSync(path, JSON.stringify(lhrPayload(lcpMs)))
    const seconds = baseSeconds + index
    utimesSync(path, seconds, seconds)
    return path
  })
}

const runReport = ({
  currentLcpMs = 1300,
  measuredAt = new Date().toISOString(),
  baselineLcpMs = 1300,
} = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'ordynariat-lighthouse-'))
  try {
    const { distDir, baselinePath } = writeEnvironment(dir, measuredAt, baselineLcpMs)
    const reportPath = join(dir, 'report.json')
    writeFileSync(reportPath, JSON.stringify(lhrPayload(currentLcpMs)))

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

const writeRouteManifest = (dir, paths, { route = '/plan', representativeIndex = 1 } = {}) => {
  writeFileSync(
    join(dir, 'manifest.json'),
    JSON.stringify(
      paths.map((path, index) => ({
        url: `http://localhost:4173${route}`,
        isRepresentativeRun: index === representativeIndex,
        htmlPath: path.replace(/\.json$/, '.html'),
        jsonPath: path,
      })),
    ),
  )
}

const runMultiRunReport = ({ lcps, representativeIndex = 1, baselineLcpMs = 604.2 }) => {
  const dir = mkdtempSync(join(tmpdir(), 'ordynariat-lighthouse-'))
  try {
    const { distDir, baselinePath } = writeEnvironment(dir, new Date().toISOString(), baselineLcpMs)
    const reportsDir = join(dir, 'reports')
    mkdirSync(reportsDir)
    const paths = writeRuns(reportsDir, lcps)
    writeRouteManifest(reportsDir, paths, { representativeIndex })
    const result = spawnSync(
      process.execPath,
      [REPORT_SCRIPT, paths[representativeIndex], baselinePath, distDir],
      { encoding: 'utf8' },
    )
    return { result, paths }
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

test('5 przebiegów bez manifestu: najnowszy odstający nie wygrywa z medianą LCP', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ordynariat-lighthouse-'))
  try {
    const { distDir, baselinePath } = writeEnvironment(dir)
    const reportsDir = join(dir, 'reports')
    mkdirSync(reportsDir)
    const paths = writeRuns(reportsDir, [1280, 1300, 1310, 1320, 1600])
    const selected = lighthouseReport.findLatestReport(reportsDir)
    assert.equal(selected, paths[2])

    const result = spawnSync(process.execPath, [REPORT_SCRIPT, selected, baselinePath, distDir], {
      encoding: 'utf8',
    })
    assert.equal(result.status, 0, result.stderr)
    assert.doesNotMatch(result.stderr, /REGRESJA: LCP/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('manifest LHCI: wybiera przebieg z isRepresentativeRun', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ordynariat-lighthouse-'))
  try {
    const paths = writeRuns(dir, [1280, 1300, 1310, 1320, 1600])
    writeFileSync(
      join(dir, 'manifest.json'),
      JSON.stringify(
        paths.map((path, index) => ({
          url: 'http://localhost:4173/plan',
          isRepresentativeRun: index === 3,
          htmlPath: path.replace(/\.json$/, '.html'),
          jsonPath: path,
          summary: { performance: 0.95 },
        })),
      ),
    )
    assert.equal(lighthouseReport.findLatestReport(dir), paths[3])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('najniższe LCP 609/764/772 ms względem bazy 604,2 ms jest zielone', () => {
  const { result } = runMultiRunReport({ lcps: [609, 764, 772], representativeIndex: 1 })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /LCP \(ms\)\s+764\.0/)
  assert.match(result.stdout, /najniższe z przebiegów 609\.0 ms, limit 779\.2 ms/)
})

test('najniższe LCP 764/770/772 ms mieści się w limicie z RTT', () => {
  const { result } = runMultiRunReport({ lcps: [764, 770, 772], representativeIndex: 1 })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /najniższe z przebiegów 764\.0 ms, limit 779\.2 ms/)
})

test('prawdziwa regresja (wszystkie przebiegi >= 905 ms) kończy raport kodem 1', () => {
  const { result } = runMultiRunReport({ lcps: [905, 910, 920], representativeIndex: 1 })
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /REGRESJA: LCP/)
  assert.match(result.stdout, /najniższe z przebiegów 905\.0 ms, limit 779\.2 ms/)
})

test('jeden wolny odstający przebieg nie blokuje dwóch dobrych', () => {
  const { result } = runMultiRunReport({ lcps: [609, 772, 1500], representativeIndex: 1 })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /najniższe z przebiegów 609\.0 ms, limit 779\.2 ms/)
})

test('pojedynczy raport bez manifestu spada do własnego LCP (zielony i czerwony)', () => {
  const green = runReport({ currentLcpMs: 772, baselineLcpMs: 604.2 })
  assert.equal(green.result.status, 0, green.result.stderr)
  assert.match(green.result.stdout, /najniższe z przebiegów 772\.0 ms, limit 779\.2 ms/)

  const red = runReport({ currentLcpMs: 905, baselineLcpMs: 604.2 })
  assert.equal(red.result.status, 1, red.result.stderr)
  assert.match(red.result.stderr, /REGRESJA: LCP/)
})

test('brakujący lub uszkodzony plik przebiegu jest pomijany i nie wysypuje raportu', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ordynariat-lighthouse-'))
  try {
    const { distDir, baselinePath } = writeEnvironment(dir, new Date().toISOString(), 604.2)
    const reportsDir = join(dir, 'reports')
    mkdirSync(reportsDir)
    const paths = writeRuns(reportsDir, [900, 910])
    writeFileSync(join(reportsDir, 'broken.json'), '{niepoprawny')
    writeRouteManifest(
      reportsDir,
      [join(reportsDir, 'missing.json'), join(reportsDir, 'broken.json'), ...paths],
      {
        representativeIndex: 2,
      },
    )
    const result = spawnSync(process.execPath, [REPORT_SCRIPT, paths[0], baselinePath, distDir], {
      encoding: 'utf8',
    })
    assert.equal(result.status, 1, result.stderr)
    assert.match(result.stderr, /REGRESJA: LCP/)
    assert.match(result.stdout, /najniższe z przebiegów 900\.0 ms, limit 779\.2 ms/)
    assert.equal(lighthouseReport.LCP_RTT_TOLERANCE_MS, 175)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('lowestRouteLcp pomija brakujące i uszkodzone przebiegi', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ordynariat-lighthouse-'))
  try {
    const paths = writeRuns(dir, [764, 772])
    writeFileSync(join(dir, 'broken.json'), '{niepoprawny')
    writeRouteManifest(dir, [join(dir, 'missing.json'), join(dir, 'broken.json'), ...paths])
    assert.equal(lighthouseReport.lowestRouteLcp(dir, '/plan'), 764)
    assert.equal(lighthouseReport.lowestRouteLcp(dir, '/mapa'), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

const writeMultiRouteFixture = (dir, routeData, measuredAt = new Date().toISOString()) => {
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
  const reportsDir = join(dir, 'reports')
  mkdirSync(reportsDir, { recursive: true })
  const manifest = []
  const routes = {}
  let idx = 0
  for (const [route, cfg] of Object.entries(routeData)) {
    routes[route] = {
      lcpMs: cfg.baselineLcpMs,
      cls: 0.01,
      tbtMs: 10,
      startJsKb: 200,
      measuredAt: cfg.measuredAt ?? measuredAt,
    }
    if (cfg.lcps) {
      cfg.lcps.forEach((lcpMs, runIndex) => {
        idx += 1
        const path = join(reportsDir, `lhr-${idx}.json`)
        writeFileSync(
          path,
          JSON.stringify({
            requestedUrl: `http://localhost:4173${route}`,
            finalDisplayedUrl: `http://localhost:4173${route}`,
            audits: {
              'largest-contentful-paint': { numericValue: lcpMs },
              'cumulative-layout-shift': { numericValue: 0.01 },
              'total-blocking-time': { numericValue: 10 },
              'resource-summary:script:size': { numericValue: 200000 },
            },
          }),
        )
        manifest.push({
          url: `http://localhost:4173${route}`,
          isRepresentativeRun: runIndex === 0,
          htmlPath: path.replace(/\.json$/, '.html'),
          jsonPath: path,
        })
      })
    }
  }
  writeFileSync(join(reportsDir, 'manifest.json'), JSON.stringify(manifest))
  const baselinePath = join(dir, 'baseline.json')
  writeFileSync(baselinePath, JSON.stringify({ routes }))
  return { reportsDir, baselinePath, distDir }
}

test('porównanie wszystkich tras z baseline.json bez podania pliku kończy się kodem 0', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ordynariat-lighthouse-multi-'))
  try {
    const { reportsDir, baselinePath, distDir } = writeMultiRouteFixture(dir, {
      '/logowanie': { baselineLcpMs: 600, lcps: [620, 630] },
      '/modlitwy': { baselineLcpMs: 700, lcps: [710, 720] },
      '/spiewnik': { baselineLcpMs: 800, lcps: [810, 820] },
    })
    const result = spawnSync(process.execPath, [REPORT_SCRIPT, '', baselinePath, distDir], {
      encoding: 'utf8',
      env: { ...process.env, LIGHTHOUSE_REPORT_DIR: reportsDir },
    })
    assert.equal(result.status, 0, result.stderr + result.stdout)
    assert.match(result.stdout, /Trasa: \/logowanie/)
    assert.match(result.stdout, /Trasa: \/modlitwy/)
    assert.match(result.stdout, /Trasa: \/spiewnik/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('regresja LCP na jednej z wielu tras (/spiewnik) kończy raport kodem 1', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ordynariat-lighthouse-multi-'))
  try {
    const { reportsDir, baselinePath, distDir } = writeMultiRouteFixture(dir, {
      '/logowanie': { baselineLcpMs: 600, lcps: [620] },
      '/modlitwy': { baselineLcpMs: 700, lcps: [710] },
      '/spiewnik': { baselineLcpMs: 800, lcps: [1200] },
    })
    const result = spawnSync(process.execPath, [REPORT_SCRIPT, '', baselinePath, distDir], {
      encoding: 'utf8',
      env: { ...process.env, LIGHTHOUSE_REPORT_DIR: reportsDir },
    })
    assert.equal(result.status, 1, result.stdout)
    assert.match(result.stderr, /\/spiewnik/)
    assert.match(result.stderr, /REGRESJA: LCP/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('brak raportu w manifeście dla trasy z baseline.json kończy raport kodem 1', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ordynariat-lighthouse-multi-'))
  try {
    const { reportsDir, baselinePath, distDir } = writeMultiRouteFixture(dir, {
      '/logowanie': { baselineLcpMs: 600, lcps: [620] },
      '/modlitwy': { baselineLcpMs: 700 },
    })
    const result = spawnSync(process.execPath, [REPORT_SCRIPT, '', baselinePath, distDir], {
      encoding: 'utf8',
      env: { ...process.env, LIGHTHOUSE_REPORT_DIR: reportsDir },
    })
    assert.equal(result.status, 1, result.stdout)
    assert.match(result.stderr, /\/modlitwy/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
