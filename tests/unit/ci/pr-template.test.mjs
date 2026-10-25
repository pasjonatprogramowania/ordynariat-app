// Test szablonu PR (D-09): sekcje dowodu, zadania z backlogu,
// wyniku Lighthouse i zgody na operacje GitHub.
// Szablon tworzy inny agent równolegle — ten test go tylko sprawdza.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const SCIEZKA = join(ROOT, '.github', 'pull_request_template.md')

const tresc = readFileSync(SCIEZKA, 'utf8')

test('szablon zawiera sekcję „Dowód wykonania"', () => {
  assert.match(tresc, /Dowód wykonania/)
})

test('szablon zawiera sekcję „Zadanie z backlogu"', () => {
  assert.match(tresc, /Zadanie z backlogu/)
})

test('szablon zawiera sekcję „Wynik Lighthouse"', () => {
  assert.match(tresc, /Wynik Lighthouse/)
})

test('szablon zawiera checkbox o braku operacji na GitHubie bez zgody', () => {
  assert.match(tresc, /Nie wykonano żadnej operacji na GitHubie bez zgody/)
})

test('szablon ma co najmniej 8 checkboxów (- [ ])', () => {
  const checkboxy = tresc.match(/- \[ \]/g) ?? []
  assert.ok(checkboxy.length >= 8, `za mało checkboxów: ${checkboxy.length}`)
})
