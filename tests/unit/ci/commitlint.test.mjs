// Testy konwencji commitów (D-09, AGENTS.md §4.2).
// Ograniczenie: `feat(auth): …` to przykład z AGENTS.md, a `auth` nie ma na liście
// zakresów — asercja sprawdza więc, że scope-enum ZAWIERA wszystkie zakresy
// z AGENTS.md (nadzbiór dozwolony), a nie że jest im równy.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import lint from '@commitlint/lint'
import config from '../../../commitlint.config.js'

// Typy i zakresy z AGENTS.md §4.2 (Conventional Commits).
const TYPY = ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert']
const ZAKRESY = ['api', 'web', 'admin', 'ui', 'shared', 'api-client', 'infra', 'ci', 'docs', 'adr', 'deps']

function wartoscReguly(nazwa) {
  const regula = config.rules?.[nazwa]
  assert.ok(regula, `brak reguły ${nazwa} w commitlint.config.js`)
  // Reguła to [poziom, kiedy, wartość] — wartość jest na indeksie 2.
  return regula[2]
}

test('type-enum zawiera wszystkie typy z AGENTS.md §4.2', () => {
  const dozwolone = wartoscReguly('type-enum')
  for (const typ of TYPY) {
    assert.ok(dozwolone.includes(typ), `brak typu ${typ} w type-enum`)
  }
})

test('scope-enum zawiera wszystkie zakresy z AGENTS.md §4.2', () => {
  const dozwolone = wartoscReguly('scope-enum')
  for (const zakres of ZAKRESY) {
    assert.ok(dozwolone.includes(zakres), `brak zakresu ${zakres} w scope-enum`)
  }
})

test('poprawny commit przechodzi: feat(auth): add OTP resend cooldown', async () => {
  const wynik = await lint('feat(auth): add OTP resend cooldown', config.rules, config)
  assert.equal(wynik.valid, true, JSON.stringify(wynik.errors))
})

test('commit bez formatu nie przechodzi: poprawki po review', async () => {
  const wynik = await lint('poprawki po review', config.rules, config)
  assert.equal(wynik.valid, false)
})

test('feat bez zakresu nie przechodzi (zakres wymagany dla feat)', async () => {
  // Config D-09 wymaga zakresu dla typów feat i fix (reguła scope-empty).
  // Jeśli config nie wymusza zakresu warunkowo, ta asercja reguł pokaże
  // ograniczenie zamiast cicho przepuszczać commity bez zakresu.
  const poziomScopeEmpty = config.rules?.['scope-empty']?.[0]
  assert.ok(
    poziomScopeEmpty === 2,
    'config nie wymusza zakresu (scope-empty ma nie być ostrzeżeniem ani być wyłączone)',
  )
  const wynik = await lint('feat: bez zakresu', config.rules, config)
  assert.equal(wynik.valid, false)
})
