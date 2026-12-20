// Testy allowlisty gitleaks (#257, AGENTS.md §5 i §9): `.gitleaks.toml` nie może
// wyciszać całej dokumentacji ani całych testów integracyjnych, a wyjątki dla
// fikcyjnych haseł i kodów muszą pasować do konkretnych treści.
// Uwaga: to sprawdzenie semantyczne bez binarki gitleaks; pełny skan historii
// wykonuje job `Gitleaks` w .github/workflows/security.yml.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const config = readFileSync(join(ROOT, '.gitleaks.toml'), 'utf8')

// Literały TOML w tablicy `nazwa = [ … ]`: '''…''', '…' lub "…". Linie komentarza `#` są pomijane.
function readArrayValues(name) {
  const block = config.match(new RegExp(`^${name} = \\[([\\s\\S]*?)^\\]`, 'm'))
  assert.ok(block, `brak tablicy ${name} w .gitleaks.toml`)
  const body = block[1]
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n')
  return [...body.matchAll(/'''([\s\S]*?)'''|'([^'\n]*)'|"((?:[^"\\\n]|\\.)*)"/g)].map(
    (m) => m[1] ?? m[2] ?? m[3],
  )
}

// Go używa składni `(?i)` na początku wzorca; w JS to flaga `i`.
function toRegExp(pattern) {
  if (pattern.startsWith('(?i)')) return new RegExp(pattern.slice(4), 'i')
  return new RegExp(pattern)
}

const pathPatterns = readArrayValues('paths').map(toRegExp)
const contentPatterns = readArrayValues('regexes').map(toRegExp)

const matchesPath = (file) => pathPatterns.some((re) => re.test(file))
const matchesContentException = (content) => contentPatterns.some((re) => re.test(content))

test('parser odczytuje allowlisty z .gitleaks.toml', () => {
  // Sprawdza, że asercje poniżej nie przechodzą pusto, bo tablica nie została odczytana.
  assert.ok(pathPatterns.length > 0, 'nie odczytano allowlisty ścieżek')
  assert.ok(contentPatterns.length > 0, 'nie odczytano allowlisty treści')
  assert.ok(matchesPath('tests/fixtures/sample.json'), 'wzorzec tests/fixtures nie działa')
  assert.ok(matchesContentException("token = 'sekret-tajny-123'"), 'wyjątek sekret-tajny-123 nie działa')
})

test('allowlista ścieżek nie wycisza dokumentacji w docs/', () => {
  for (const file of ['docs/architecture/rodo.md', 'docs/adr/0010-lokalizacja-bezpieczenstwo-danych.md']) {
    assert.equal(matchesPath(file), false, `${file} nie może być wyciszony allowlistą ścieżek`)
  }
})

test('allowlista ścieżek nie wycisza tests/integration', () => {
  for (const file of ['tests/integration/gdpr.test.mjs', 'tests/integration/push-worker-account.test.mjs']) {
    assert.equal(matchesPath(file), false, `${file} nie może być wyciszony allowlistą ścieżek`)
  }
})

test('allowlista ścieżek nie wycisza seedów API', () => {
  for (const file of ['apps/api/seed/seed.mjs', 'apps/api/seed/data/pilgrimages.json']) {
    assert.equal(matchesPath(file), false, `${file} nie może być wyciszony allowlistą ścieżek`)
  }
})

test('fikcyjne hasło i kod z testów integracyjnych są dozwolone przez regex treści', () => {
  for (const line of [
    "password: 'inne-haslo-12345'",
    "passwordConfirm: 'inne-haslo-12345'",
    "body: JSON.stringify({ token: 'tok', otpCode: '000000' })",
  ]) {
    assert.ok(matchesContentException(line), `brak wyjątku treści dla: ${line}`)
  }
})

test('wyjątek kodu OTP nie wycisza innych kodów', () => {
  // Kod składany w runtime, żeby sam plik nie zawierał sześciocyfrowego literału OTP.
  const otherCode = '12345' + '7'
  assert.equal(matchesContentException(`body: JSON.stringify({ otpCode: '${otherCode}' })`), false)
})

test('wyjątki treści nie wyciszają wzorca prawdziwego tokenu', () => {
  // Fikcyjny token w formacie GitHub PAT, składany w runtime, żeby sam plik nie zawierał
  // literału pasującego do reguły github-pat.
  const fakePat = 'ghp_' + 'abcdefghijklmnopqrstuvwxyz0123456789'
  assert.equal(matchesContentException(fakePat), false)
})
