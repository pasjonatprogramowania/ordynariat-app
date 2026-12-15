// #394: zasady harnessu testów integracyjnych w CI.
// - harness nie celuje w stały port dev/Docker 8090 (AGENTS.md § 11),
// - testy nie pomijają się po cichu, gdy nie ma serwera,
// - każde wyłączenie testu z tekstowym powodem ma ponytail i numer issue,
// - job integracyjny w CI uruchamia pełny zestaw i ma czas na niego.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const INTEGRATION = join(ROOT, 'tests', 'integration')

/** Wszystkie pliki .mjs/.ts w tests/integration (rekurencyjnie): ścieżka, linie i pełna treść. */
function integrationSources() {
  const files = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (/\.(mjs|ts)$/.test(entry.name)) {
        const text = readFileSync(path, 'utf8')
        files.push({ path: relative(ROOT, path).replaceAll('\\', '/'), lines: text.split('\n'), text })
      }
    }
  }
  walk(INTEGRATION)
  return files
}

const ci = YAML.parse(readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8'))

test('harness nie celuje w stały port dev/Docker 8090 (ani w kodzie, ani w komentarzach)', () => {
  const offenders = integrationSources().flatMap(({ path, lines }) =>
    lines.flatMap((line, i) => (line.includes('8090') ? [`${path}:${i + 1}`] : [])),
  )
  assert.deepEqual(offenders, [], `odwołania do 8090: ${offenders.join(', ')}`)
})

test('testy nie pomijają się po cichu, gdy nie ma serwera (skip: !UP)', () => {
  const offenders = integrationSources().flatMap(({ path, lines }) =>
    lines.flatMap((line, i) => (/skip:\s*!UP\b/.test(line) ? [`${path}:${i + 1}`] : [])),
  )
  assert.deepEqual(offenders, [], `ciche pominięcia: ${offenders.join(', ')}`)
})

test('każde wyłączenie testu z tekstowym powodem ma ponytail i numer issue', () => {
  const bad = []
  for (const { path, lines, text } of integrationSources()) {
    lines.forEach((line, i) => {
      const match = line.match(/skip:\s*(?:'([^']*)'|([A-Za-z_]\w*))/)
      if (!match) return
      let reason = match[1]
      if (reason === undefined) {
        // Zmienna niebędąca stałym tekstem (np. platforma: skip: SKIP) nie jest wyłączeniem testu z powodem.
        const decl = text.match(new RegExp(`const ${match[2]} = '([^']*)'`))
        if (!decl) return
        reason = decl[1]
      }
      if (!/ponytail:.*issue #\d+/.test(reason)) bad.push(`${path}:${i + 1}`)
    })
  }
  assert.deepEqual(bad, [], `wyłączenia bez ponytail/issue: ${bad.join(', ')}`)
})

test('ci.yml: job integration uruchamia pełny zestaw przez npm run test:integration', () => {
  // Krok DR celowo wylicza trzy pliki (supply-chain pilnuje ich nazw), więc pomijamy go w tej asercji.
  const steps = ci.jobs.integration.steps.filter((step) => !step.name?.startsWith('Testy DR'))
  const runs = steps.map((step) => step.run ?? '').join('\n')
  assert.match(runs, /npm run test:integration/)
  assert.doesNotMatch(runs, /for plik in/, 'lista plików w CI zamiast pełnego zestawu')
})

test('ci.yml: job integration ma czas na pełny zestaw serialnie (lokalnie ~33 min)', () => {
  const limit = ci.jobs.integration['timeout-minutes']
  assert.ok(limit >= 45, `timeout-minutes=${limit}, potrzeba >= 45`)
})
