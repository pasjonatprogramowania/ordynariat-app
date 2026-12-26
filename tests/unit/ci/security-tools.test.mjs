// Pilnuje niezmienników ADR-0143, których sam skan nie wykryje: przypiętych wersji,
// braku telemetrii i tego, że znalezisko naprawdę czerwieni job.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const read = (path) => readFileSync(join(ROOT, path), 'utf8')
const { on, jobs, concurrency } = YAML.parse(read('.github/workflows/security.yml'))

test('CodeQL działa na każdym PR i po scaleniu do master, a jego awaria jest widoczna', () => {
  assert.ok('pull_request' in on)
  // Skan master po scaleniu: punkt odniesienia dla PR-ów, zamyka też poprawione alerty.
  assert.deepEqual(on.push, { branches: ['master'] })
  // Scalenie do master nie przerywa cotygodniowego skanu całej historii.
  assert.match(concurrency.group, /github\.event_name/)
  assert.equal(jobs.codeql.if, undefined)
  assert.equal(jobs.codeql['continue-on-error'], undefined)
})

test('Semgrep: przypięty obraz i reguły, bez sieci i telemetrii, blokuje', () => {
  const script = read('scripts/ci/semgrep.sh')
  assert.match(script, /^IMAGE='semgrep\/semgrep:[\d.]+@sha256:[0-9a-f]{64}'$/m)
  assert.match(script, /^RULES_SHA='[0-9a-f]{40}'/m)
  for (const flag of ['--metrics=off', '--error', '--network none', 'PartialParsing'])
    assert.ok(script.includes(flag), flag)
  assert.ok(jobs.semgrep, 'brak joba semgrep')
  assert.equal(jobs.semgrep['continue-on-error'], undefined)
  assert.deepEqual(jobs.semgrep.permissions, { contents: 'read' })
  assert.ok(jobs.semgrep.steps.some((step) => step.run === 'bash scripts/ci/semgrep.sh'))
})

test('Trivy sprawdza repozytorium: Dockerfile i podatności z plików lock', () => {
  assert.ok(jobs['repo-config'], 'brak joba repo-config')
  assert.equal(jobs['repo-config']['continue-on-error'], undefined)
  const scan = jobs['repo-config'].steps.find((step) => step.with?.['scan-type'] === 'fs')
  assert.equal(scan.with.scanners, 'vuln,misconfig')
  const gate = jobs['repo-config'].steps.find((step) => step.run?.includes('trivy-repo.json'))
  assert.match(gate.run, /CRITICAL.*Misconfigurations.*== 0/s)
  assert.match(gate.run, /Trivy nie sprawdził/)
})

test('pre-commit sprawdza sekrety w plikach dodanych do commita', () => {
  assert.match(read('.husky/pre-commit'), /gitleaks git --staged --redact/)
})
