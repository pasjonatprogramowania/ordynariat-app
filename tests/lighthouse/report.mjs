#!/usr/bin/env node
/**
 * Porównanie raportu Lighthouse z bazą (P-10).
 *
 * Wyjście: tabela zmian LCP/CLS/TBT/Start JS. Kod 1, gdy najniższe LCP
 * przebiegów przekroczy limit względem `baseline.json` albo baza przekroczy 90 dni.
 *
 * Użycie: node tests/lighthouse/report.mjs [raport-lighthouse.json] [baseline.json] [katalog-dist]
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { computeStartJs } from '../../scripts/check-bundle-size.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const DEFAULT_BASELINE = join(HERE, 'baseline.json')
const REPORT_DIR = join(HERE, 'reports')
const defaultReportDir = () => process.env.LIGHTHOUSE_REPORT_DIR || REPORT_DIR
export const LCP_REGRESSION_LIMIT = 0.15
/** Symulowany LCP jest kwantowany przez RTT (150 ms); 175 ms to jedno RTT plus margines. */
export const LCP_RTT_TOLERANCE_MS = 175
/** Budżet TBT z asercji w lighthouserc.json (mediana z 3 przebiegów). */
export const TBT_BUDGET_MS = 300
export const BASELINE_MAX_AGE_DAYS = 90
const DAY_MS = 24 * 60 * 60 * 1000

export const isBaselineFresh = (baseline, now = new Date()) => {
  const measuredAt = Date.parse(baseline.measuredAt)
  return Number.isFinite(measuredAt) && now.getTime() - measuredAt <= BASELINE_MAX_AGE_DAYS * DAY_MS
}

/** Wyciąga metryki z formatu raportu Lighthouse. */
export const metricsFromLighthouse = (report) => ({
  lcpMs: report.audits['largest-contentful-paint'].numericValue,
  cls: report.audits['cumulative-layout-shift'].numericValue,
  tbtMs: report.audits['total-blocking-time'].numericValue,
})

const pct = (current, base) => {
  if (!base) return '—'
  const change = ((current - base) / base) * 100
  return `${change >= 0 ? '+' : ''}${change.toFixed(1)}%`
}

/**
 * Różnica bezwzględna: TBT (kilka ms) i CLS (tysięczne) mają bazę bliską zera,
 * więc procent byłby samym szumem (np. +1480% przy 5 → 79 ms).
 */
const delta = (current, base, { digits, unit }) => {
  const change = current - base
  return `${change >= 0 ? '+' : ''}${change.toFixed(digits)}${unit}`
}

const lcpRegressionLimit = (baselineLcpMs) =>
  Math.max(baselineLcpMs * (1 + LCP_REGRESSION_LIMIT), baselineLcpMs + LCP_RTT_TOLERANCE_MS)

/**
 * Zwraca wiersze porównania i informację o regresji LCP.
 * @param {number} [lowestLcpMs] najniższe LCP przebiegów trasy (domyślnie bieżące LCP)
 * @returns {{ rows: Array<{ name: string, current: number, baseline: number, change: string }>, lcpRegressed: boolean }}
 */
export const compareReports = (current, baseline, lowestLcpMs = current.lcpMs) => {
  const rows = [
    { name: 'LCP (ms)', current: current.lcpMs, baseline: baseline.lcpMs },
    { name: 'CLS', current: current.cls, baseline: baseline.cls, absolute: { digits: 3, unit: '' } },
    {
      name: 'TBT (ms)',
      current: current.tbtMs,
      baseline: baseline.tbtMs,
      absolute: { digits: 1, unit: ' ms' },
    },
    { name: 'Start JS (gzip, kB)', current: current.startJsKb, baseline: baseline.startJsKb },
  ].map(({ absolute, ...row }) => ({
    ...row,
    change: absolute ? delta(row.current, row.baseline, absolute) : pct(row.current, row.baseline),
  }))

  return {
    rows,
    lcpRegressed: lowestLcpMs > lcpRegressionLimit(baseline.lcpMs),
  }
}

const resolveManifestReportPath = (dir, jsonPath) => {
  if (typeof jsonPath !== 'string' || !jsonPath) return null
  const candidates = isAbsolute(jsonPath) ? [jsonPath, join(dir, basename(jsonPath))] : [join(dir, jsonPath)]
  return candidates.find((candidate) => existsSync(candidate)) ?? null
}

const readLcpMs = (path) => {
  try {
    const report = JSON.parse(readFileSync(path, 'utf8'))
    const value = report.audits?.['largest-contentful-paint']?.numericValue
    return typeof value === 'number' && Number.isFinite(value) ? value : null
  } catch {
    return null
  }
}

/** Wpisuje trasę z URL-a raportu, bez końcowego ukośnika (`/plan/` -> `/plan`). */
const routeFromUrl = (url) => {
  if (typeof url !== 'string' || !url) return null
  try {
    const path = decodeURIComponent(new URL(url).pathname).replace(/\/+$/, '')
    return path || '/'
  } catch {
    return null
  }
}

const readManifest = (dir) => {
  const manifestPath = join(dir, 'manifest.json')
  if (!existsSync(manifestPath)) return null
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    return Array.isArray(manifest) ? manifest : null
  } catch {
    return null // uszkodzony manifest -> wybór po medianie LCP
  }
}

/**
 * Najniższe LCP spośród wszystkich przebiegów trasy z manifestu LHCI.
 * Brakujące i uszkodzone pliki przebiegów są pomijane.
 * @returns {number | null}
 */
export const lowestRouteLcp = (dir, route) => {
  const manifest = readManifest(dir)
  if (!manifest) return null
  const lcps = manifest
    .filter((entry) => routeFromUrl(entry?.url) === route)
    .map((entry) => {
      const path = resolveManifestReportPath(dir, entry.jsonPath)
      return path ? readLcpMs(path) : null
    })
    .filter((lcp) => lcp !== null)
  return lcps.length ? Math.min(...lcps) : null
}

/**
 * Reprezentatywne raporty wszystkich tras z manifestu LHCI, po jednym na trasę.
 * @returns {Array<{ route: string, path: string }>}
 */
export const findRepresentativeReports = (dir = defaultReportDir()) => {
  const manifest = readManifest(dir)
  if (!manifest) return []
  const reports = []
  const seen = new Set()
  for (const entry of manifest) {
    if (entry?.isRepresentativeRun !== true) continue
    const route = routeFromUrl(entry.url)
    const path = resolveManifestReportPath(dir, entry.jsonPath)
    if (!route || !path || seen.has(route)) continue
    seen.add(route)
    reports.push({ route, path })
  }
  return reports
}

/**
 * Wybiera reprezentatywny raport JSON z katalogu artefaktów LHCI: z manifestu
 * (`isRepresentativeRun`, preferując `/plan`), a bez manifestu przebieg z medianą LCP.
 */
export const findLatestReport = (dir = defaultReportDir()) => {
  if (!existsSync(dir)) return null
  const manifest = readManifest(dir)
  if (manifest) {
    const representatives = manifest.filter((entry) => entry?.isRepresentativeRun === true)
    const chosen = representatives.find((entry) => routeFromUrl(entry.url) === '/plan') ?? representatives[0]
    const chosenPath = chosen && resolveManifestReportPath(dir, chosen.jsonPath)
    if (chosenPath) return chosenPath
  }
  const runs = readdirSync(dir)
    .filter((name) => name.endsWith('.json') && name !== 'manifest.json')
    .sort()
    .map((name) => {
      const path = join(dir, name)
      return { path, lcpMs: readLcpMs(path) }
    })
    .filter((run) => run.lcpMs !== null)
    .sort((a, b) => a.lcpMs - b.lcpMs || a.path.localeCompare(b.path))
  if (!runs.length) return null
  return runs[Math.floor((runs.length - 1) / 2)].path
}

const summaryRow = (path) => {
  try {
    const { lcpMs, cls, tbtMs } = metricsFromLighthouse(JSON.parse(readFileSync(path, 'utf8')))
    return `${lcpMs.toFixed(1).padStart(10)}${cls.toFixed(3).padStart(9)}${tbtMs.toFixed(1).padStart(11)}`
  } catch {
    return `${'—'.padStart(10)}${'—'.padStart(9)}${'—'.padStart(11)}`
  }
}

/** Zwięzła tabela wszystkich tras z manifestu; porównanie z bazą obejmuje trasy z baseline.json. */
const printRouteSummary = (dir = defaultReportDir()) => {
  const reports = findRepresentativeReports(dir)
  if (!reports.length) return
  console.log('Podsumowanie tras (mediana z 3 przebiegów):')
  console.log(`${'Trasa'.padEnd(12)}${'LCP (ms)'.padStart(10)}${'CLS'.padStart(9)}${'TBT (ms)'.padStart(11)}`)
  for (const { route, path } of reports) {
    console.log(`${route.padEnd(12)}${summaryRow(path)}`)
  }
  console.log('')
}

/** Porównuje jeden raport z bazą; zwraca false przy nieaktualnej bazie lub regresji LCP. */
const evaluateReport = ({ reportPath, baselineFile, distDir, manifestRouteHint } = {}) => {
  const report = JSON.parse(readFileSync(reportPath, 'utf8'))
  const reportUrl = report.finalDisplayedUrl ?? report.finalUrl ?? report.requestedUrl
  const route = decodeURIComponent(new URL(reportUrl).pathname)
  const manifestRoute = manifestRouteHint ?? routeFromUrl(reportUrl) ?? route
  const baseline = baselineFile.routes?.[route] ?? baselineFile.routes?.[manifestRoute]
  if (!baseline) {
    console.error(`Brak baseline dla trasy ${route}.`)
    return false
  }

  const measured = metricsFromLighthouse(report)
  const current = {
    ...measured,
    startJsKb: computeStartJs(distDir).totalBytes / 1024,
  }
  const manifestLowestLcpMs = lowestRouteLcp(dirname(reportPath), manifestRoute)
  const lowestLcpMs = manifestLowestLcpMs ?? measured.lcpMs
  const lcpLimitMs = lcpRegressionLimit(baseline.lcpMs)
  const { rows, lcpRegressed } = compareReports(current, baseline, lowestLcpMs)

  console.log(`Trasa: ${route}`)
  console.log(`${'Metryka'.padEnd(24)}  bieżąco      baza      zmiana`)
  for (const row of rows) {
    console.log(
      `${row.name.padEnd(24)} ${String(row.current.toFixed(1)).padStart(9)} ${String(row.baseline.toFixed(1)).padStart(9)} ${row.change.padStart(10)}`,
    )
  }
  if (manifestLowestLcpMs == null) {
    console.log('LCP: brak przebiegów trasy w manifeście, użyto wybranego raportu.')
  }
  console.log(`LCP: najniższe z przebiegów ${lowestLcpMs.toFixed(1)} ms, limit ${lcpLimitMs.toFixed(1)} ms.`)
  console.log(
    `TBT: budżet ${TBT_BUDGET_MS} ms (mediana z 3 przebiegów, egzekwowany przez lighthouserc.json).`,
  )
  let ok = true
  if (!isBaselineFresh(baseline)) {
    console.error(
      `NIEAKTUALNA BAZA: pomiar dla ${route} przekroczył ${BASELINE_MAX_AGE_DAYS} dni lub ma błędną datę.`,
    )
    ok = false
  }
  if (lcpRegressed) {
    console.error(
      `REGRESJA: LCP (${route}): najniższe ${lowestLcpMs.toFixed(1)} ms przekracza limit ${lcpLimitMs.toFixed(1)} ms.`,
    )
    ok = false
  }
  return ok
}

const main = () => {
  const explicitReport = process.argv[2]
  const distDir = process.argv[4]

  if (explicitReport) {
    if (!existsSync(explicitReport)) {
      console.error('Brak raportu Lighthouse. Uruchom `npx lhci autorun` albo podaj ścieżkę.')
      process.exitCode = 2
      return
    }
    const baselineFile = JSON.parse(readFileSync(process.argv[3] ?? DEFAULT_BASELINE, 'utf8'))
    if (!evaluateReport({ reportPath: explicitReport, baselineFile, distDir })) process.exitCode = 1
    return
  }

  const reportDir = defaultReportDir()
  printRouteSummary(reportDir)
  const baselineFile = JSON.parse(readFileSync(process.argv[3] ?? DEFAULT_BASELINE, 'utf8'))
  const reports = findRepresentativeReports(reportDir)
  if (!reports.length) {
    const reportPath = findLatestReport(reportDir)
    if (!reportPath || !existsSync(reportPath)) {
      console.error('Brak raportu Lighthouse. Uruchom `npx lhci autorun` albo podaj ścieżkę.')
      process.exitCode = 2
      return
    }
    if (!evaluateReport({ reportPath, baselineFile, distDir })) process.exitCode = 1
    return
  }

  const byRoute = new Map(reports.map(({ route, path }) => [route, path]))
  let failed = false
  for (const route of Object.keys(baselineFile.routes ?? {})) {
    const reportPath = byRoute.get(route)
    if (!reportPath) {
      console.error(`Brak raportu Lighthouse dla trasy ${route}.`)
      failed = true
      continue
    }
    if (!evaluateReport({ reportPath, baselineFile, distDir, manifestRouteHint: route })) failed = true
  }
  if (failed) process.exitCode = 1
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main()
