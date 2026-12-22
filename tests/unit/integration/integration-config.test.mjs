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

function hasPonytailIssue(lines, index) {
  const context = [lines[index]]
  for (let i = index - 1; i >= 0 && /^\s*\/\//.test(lines[i]); i -= 1) context.unshift(lines[i])
  return /ponytail:.*issue #\d+/.test(context.join('\n'))
}

function skipOffenders(sources) {
  const bad = []
  for (const { path, lines, text } of sources) {
    lines.forEach((line, i) => {
      if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return
      const skipCall = /\b(?:describe|it|test)\.(?:skipIf|skip|todo)\s*\(/.test(line)
      const match = line.match(/skip:\s*(?:'([^']*)'|([A-Za-z_]\w*))/)
      if (!skipCall && !match) return
      const justified = hasPonytailIssue(lines, i)
      if (skipCall) {
        if (!justified) bad.push(`${path}:${i + 1}`)
        return
      }
      let reason = match[1]
      if (reason === undefined) {
        if (match[2] === 'false') return
        if (match[2] === 'true') {
          if (!justified) bad.push(`${path}:${i + 1}`)
          return
        }
        // Zmienna niebędąca stałym tekstem (np. platforma: skip: SKIP) nie jest wyłączeniem testu z powodem.
        const decl = text.match(new RegExp(`const ${match[2]} = '([^']*)'`))
        if (!decl) return
        reason = decl[1]
      }
      if (!justified && !/ponytail:.*issue #\d+/.test(reason)) bad.push(`${path}:${i + 1}`)
    })
  }
  return bad
}

const sourceFixtures = (sources) =>
  sources.map((text, index) => ({
    path: `fixture-${index}.mjs`,
    lines: text.split('\n'),
    text,
  }))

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
  const bad = skipOffenders(integrationSources())
  assert.deepEqual(bad, [], `wyłączenia bez ponytail/issue: ${bad.join(', ')}`)
})

test('strażnik wykrywa wszystkie formy pominięcia bez ponytail/issue', () => {
  const forms = [
    "describe.skipIf(!READY)('suite', () => {})",
    "it.skipIf(!READY)('test', () => {})",
    "it.skip('test', () => {})",
    "test.skip('test', () => {})",
    "describe.skip('suite', () => {})",
    "it.todo('test')",
    "test.todo('test')",
    "test('test', { skip: 'brak powodu' }, () => {})",
    "test('test', { skip: true }, () => {})",
  ]
  const bad = skipOffenders(sourceFixtures(forms))
  assert.deepEqual(
    bad,
    forms.map((_, index) => `fixture-${index}.mjs:1`),
  )
})

test('strażnik akceptuje pominięcia z bezpośrednim komentarzem ponytail/issue', () => {
  const forms = [
    "// ponytail: brak lokalnego PB — issue #394\ndescribe.skipIf(!READY)('suite', () => {})",
    "// ponytail: oczekuje na poprawkę — issue #525\nit.skipIf(!READY)('test', () => {})",
    "// ponytail: oczekuje na poprawkę — issue #525\nit.skip('test', () => {})",
    "// ponytail: oczekuje na poprawkę — issue #525\ntest.skip('test', () => {})",
    "// ponytail: oczekuje na poprawkę — issue #525\ndescribe.skip('suite', () => {})",
    "// ponytail: oczekuje na implementację — issue #525\nit.todo('test')",
    "// ponytail: oczekuje na implementację — issue #525\ntest.todo('test')",
    "// ponytail: oczekuje na poprawkę — issue #525\ntest('test', { skip: 'brak powodu' }, () => {})",
    "// ponytail: oczekuje na poprawkę — issue #525\ntest('test', { skip: true }, () => {})",
  ]
  assert.deepEqual(skipOffenders(sourceFixtures(forms)), [])
})

test('kontrakt: brak gotowości PocketBase w CI jest błędem, nie pominięciem', () => {
  const source = readFileSync(
    join(ROOT, 'tests', 'integration', 'contract', 'api-client.contract.integration.spec.ts'),
    'utf8',
  )
  assert.match(source, /!READY && process\.env\.CI !== undefined/)
  assert.match(source, /throw new Error/)
})

test('run-all: Vitest dostaje świeży PocketBase bez dziedziczonego limitu auth IP', () => {
  const source = readFileSync(join(ROOT, 'tests', 'integration', 'run-all.mjs'), 'utf8')
  assert.match(source, /await server\.cleanup\(\)[\s\S]*server = await ensureTestServer/)
  assert.match(source, /PB_RATE_LIMITS_DISABLED:\s*'1'/)
})

test('ci.yml: job integration uruchamia pełny zestaw przez npm run test:integration', () => {
  // Krok DR celowo wylicza trzy pliki (supply-chain pilnuje ich nazw), więc pomijamy go w tej asercji.
  const steps = ci.jobs['integration-shards'].steps.filter((step) => !step.name?.startsWith('Testy DR'))
  const runs = steps.map((step) => step.run ?? '').join('\n')
  assert.match(runs, /npm run test:integration/)
  assert.doesNotMatch(runs, /for plik in/, 'lista plików w CI zamiast pełnego zestawu')
})

test('ci.yml: timeout integration ma zapas ponad zmierzone 11 min 35 s', () => {
  const limit = ci.jobs['integration-shards']['timeout-minutes']
  assert.ok(limit >= 15, `shard integracyjny ma mieć timeout >= 15 min, jest ${limit}`)
})
