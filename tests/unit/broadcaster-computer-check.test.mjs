import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  describeComputerCheck,
  shouldAutoCheck,
  startNote,
} from '../../apps/broadcaster-desktop/ui/computer-check.js'

const idle = { running: false, phase: 'engines', elapsed_s: 0, total_s: 0, error: null }
const result = {
  title: 'Nie nadąża',
  advice: 'Użyj trybu online.',
  checked_at: '2026-01-02_03-04-05',
  stale: false,
  max_latency_ms: 19_240,
  lost: 2,
}

test('trwająca próba pokazuje etap i postęp', () => {
  const at = (phase) =>
    describeComputerCheck({
      progress: { ...idle, running: true, phase, elapsed_s: 23, total_s: 63 },
      result: null,
    }).text
  assert.match(at('engines'), /uruchamiam silniki/)
  assert.match(at('voice'), /przygotowuję mowę/)
  assert.match(at('speech'), /23 z 63 s/)
})

test('wynik podaje opóźnienie, zguby, datę i poradę', () => {
  const view = describeComputerCheck({ progress: idle, result })
  assert.equal(view.text, 'Nie nadąża. Najwyższe opóźnienie 19,2 s, zgubione zdania: 2 (02.01.2026, 03:04).')
  assert.equal(view.advice, 'Użyj trybu online.')
})

test('nieaktualny wynik prosi o powtórzenie zamiast radzić', () => {
  const stale = { ...result, stale: true }
  assert.match(describeComputerCheck({ progress: idle, result: stale }).advice, /nieaktualny/)
  assert.match(startNote({ progress: idle, result: stale }), /nieaktualny/)
  assert.doesNotMatch(startNote({ progress: idle, result: stale }), /trybu online/)
})

test('przerwana próba mówi dlaczego i zostawia poprzedni wynik', () => {
  const view = describeComputerCheck({ progress: { ...idle, error: 'Próba przerwana.' }, result })
  assert.equal(view.text, 'Próba przerwana.')
  assert.match(view.advice, /Nie nadąża/)
})

test('bez próby okno mówi o tym także przy starcie', () => {
  assert.match(describeComputerCheck({ progress: idle, result: null }).text, /nie sprawdzano/)
  assert.match(startNote({ progress: idle, result: null }), /nie sprawdzano/)
})

test('start w trakcie próby nie mówi, że komputera nie sprawdzano', () => {
  const note = startNote({ progress: { ...idle, running: true }, result: null })
  assert.match(note, /przerywa próbę/)
})

test('próba rusza sama tylko po komplecie modeli, w trybie lokalnym i bez transmisji', () => {
  const ready = {
    models: [{ downloaded: true }, { downloaded: true }],
    check: { progress: idle, result: null },
    translation: 'machine_local',
    broadcasting: false,
  }
  assert.equal(shouldAutoCheck(ready), true)
  assert.equal(
    shouldAutoCheck({ ...ready, check: { progress: idle, result: { ...result, stale: true } } }),
    true,
  )
  assert.equal(shouldAutoCheck({ ...ready, check: { progress: idle, result } }), false)
  assert.equal(
    shouldAutoCheck({ ...ready, check: { progress: { ...idle, running: true }, result: null } }),
    false,
  )
  assert.equal(shouldAutoCheck({ ...ready, broadcasting: true }), false)
  assert.equal(shouldAutoCheck({ ...ready, translation: 'machine_online' }), false)
  assert.equal(shouldAutoCheck({ ...ready, models: [{ downloaded: true }, { downloaded: false }] }), false)
  assert.equal(shouldAutoCheck({ ...ready, models: [] }), false)
})
