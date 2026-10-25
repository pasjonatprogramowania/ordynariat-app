#!/usr/bin/env node
/**
 * Porównanie raportu Lighthouse z bazą (P-10).
 *
 * Wyjście: tabela zmian LCP/CLS/TBT/rozmiaru JS. Kod 1, gdy LCP pogorszy się
 * o więcej niż 15% względem `baseline.json` - regresja blokuje merge.
 *
 * Użycie: node tests/lighthouse/report.mjs [raport-lighthouse.json] [baseline.json]
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const DEFAULT_BASELINE = join(HERE, 'baseline.json')
const REPORT_DIR = join(HERE, 'reports')
export const LCP_REGRESSION_LIMIT = 0.15

/** Wyciąga metryki z formatu raportu Lighthouse. */
export const metricsFromLighthouse = (report) => {
  const scriptSummary = report.audits['resource-summary']?.details?.items?.find(
    (item) => item.resourceType === 'script',
  )
  return {
    lcpMs: report.audits['largest-contentful-paint'].numericValue,
    cls: report.audits['cumulative-layout-shift'].numericValue,
    tbtMs: report.audits['total-blocking-time'].numericValue,
    scriptBytes:
      report.audits['resource-summary:script:size']?.numericValue ?? scriptSummary?.transferSize ?? null,
  }
}

const pct = (current, base) => {
  if (!base) return '—'
  const change = ((current - base) / base) * 100
  return `${change >= 0 ? '+' : ''}${change.toFixed(1)}%`
}

/**
 * Zwraca wiersze porównania i informację o regresji LCP.
 * @returns {{ rows: Array<{ name: string, current: number, baseline: number, change: string }>, lcpRegressed: boolean }}
 */
export const compareReports = (current, baseline) => {
  const rows = [
    { name: 'LCP (ms)', current: current.lcpMs, baseline: baseline.lcpMs },
    { name: 'CLS', current: current.cls, baseline: baseline.cls },
    { name: 'TBT (ms)', current: current.tbtMs, baseline: baseline.tbtMs },
    { name: 'initial JS (kB)', current: current.initialJsKb, baseline: baseline.initialJsKb },
  ].map((row) => ({ ...row, change: pct(row.current, row.baseline) }))

  return {
    rows,
    lcpRegressed: current.lcpMs > baseline.lcpMs * (1 + LCP_REGRESSION_LIMIT),
  }
}

/** Szuka najnowszego raportu JSON w katalogu artefaktów LHCI. */
export const findLatestReport = (dir = REPORT_DIR) => {
  if (!existsSync(dir)) return null
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.json') && name !== 'manifest.json')
    .map((name) => ({ path: join(dir, name), mtime: statSync(join(dir, name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
  return files[0]?.path ?? null
}

const main = () => {
  const reportPath = process.argv[2] ?? findLatestReport()
  if (!reportPath || !existsSync(reportPath)) {
    console.error('Brak raportu Lighthouse. Uruchom `npx lhci autorun` albo podaj ścieżkę.')
    process.exitCode = 2
    return
  }
  const report = JSON.parse(readFileSync(reportPath, 'utf8'))
  const baseline = JSON.parse(readFileSync(process.argv[3] ?? DEFAULT_BASELINE, 'utf8'))
  const measured = metricsFromLighthouse(report)
  const current = {
    ...measured,
    initialJsKb: measured.scriptBytes === null ? baseline.initialJsKb : measured.scriptBytes / 1024,
  }
  const { rows, lcpRegressed } = compareReports(current, baseline)

  console.log('Metryka            bieżąco      baza      zmiana')
  for (const row of rows) {
    console.log(
      `${row.name.padEnd(18)} ${String(row.current.toFixed(1)).padStart(9)} ${String(row.baseline.toFixed(1)).padStart(9)} ${row.change.padStart(10)}`,
    )
  }
  if (lcpRegressed) {
    console.error('REGRESJA: LCP pogorszone o więcej niż 15% względem bazy.')
    process.exitCode = 1
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main()
