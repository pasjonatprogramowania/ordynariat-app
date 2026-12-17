#!/usr/bin/env node
/**
 * Porównanie raportu Lighthouse z bazą (P-10).
 *
 * Wyjście: tabela zmian LCP/CLS/TBT/Start JS. Kod 1, gdy LCP pogorszy się
 * o więcej niż 15% względem `baseline.json` albo baza przekroczy 90 dni.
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
export const LCP_REGRESSION_LIMIT = 0.15
/** Budżet TBT z asercji w lighthouserc.json (mediana z 5 przebiegów). */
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

/**
 * Zwraca wiersze porównania i informację o regresji LCP.
 * @returns {{ rows: Array<{ name: string, current: number, baseline: number, change: string }>, lcpRegressed: boolean }}
 */
export const compareReports = (current, baseline) => {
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
    lcpRegressed: current.lcpMs > baseline.lcpMs * (1 + LCP_REGRESSION_LIMIT),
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

/**
 * Wybiera reprezentatywny raport JSON z katalogu artefaktów LHCI: z manifestu
 * (`isRepresentativeRun`), a bez manifestu przebieg z medianą LCP.
 */
export const findLatestReport = (dir = REPORT_DIR) => {
  if (!existsSync(dir)) return null
  const manifestPath = join(dir, 'manifest.json')
  if (existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
      if (Array.isArray(manifest)) {
        const representative = manifest.find((entry) => entry?.isRepresentativeRun === true)
        const representativePath = representative && resolveManifestReportPath(dir, representative.jsonPath)
        if (representativePath) return representativePath
      }
    } catch {
      // uszkodzony manifest -> wybór po medianie LCP
    }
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

const main = () => {
  const reportPath = process.argv[2] ?? findLatestReport()
  if (!reportPath || !existsSync(reportPath)) {
    console.error('Brak raportu Lighthouse. Uruchom `npx lhci autorun` albo podaj ścieżkę.')
    process.exitCode = 2
    return
  }
  const report = JSON.parse(readFileSync(reportPath, 'utf8'))
  const baselineFile = JSON.parse(readFileSync(process.argv[3] ?? DEFAULT_BASELINE, 'utf8'))
  const reportUrl = report.finalDisplayedUrl ?? report.finalUrl ?? report.requestedUrl
  const route = decodeURIComponent(new URL(reportUrl).pathname)
  const baseline = baselineFile.routes?.[route]
  if (!baseline) {
    console.error(`Brak baseline dla trasy ${route}.`)
    process.exitCode = 1
    return
  }

  const measured = metricsFromLighthouse(report)
  const current = {
    ...measured,
    startJsKb: computeStartJs(process.argv[4]).totalBytes / 1024,
  }
  const { rows, lcpRegressed } = compareReports(current, baseline)

  console.log(`Trasa: ${route}`)
  console.log(`${'Metryka'.padEnd(24)}  bieżąco      baza      zmiana`)
  for (const row of rows) {
    console.log(
      `${row.name.padEnd(24)} ${String(row.current.toFixed(1)).padStart(9)} ${String(row.baseline.toFixed(1)).padStart(9)} ${row.change.padStart(10)}`,
    )
  }
  console.log(
    `TBT: budżet ${TBT_BUDGET_MS} ms (mediana z 5 przebiegów, egzekwowany przez lighthouserc.json).`,
  )
  if (!isBaselineFresh(baseline)) {
    console.error(
      `NIEAKTUALNA BAZA: pomiar dla ${route} przekroczył ${BASELINE_MAX_AGE_DAYS} dni lub ma błędną datę.`,
    )
    process.exitCode = 1
  }
  if (lcpRegressed) {
    console.error('REGRESJA: LCP pogorszone o więcej niż 15% względem bazy.')
    process.exitCode = 1
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main()
