import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { countSteps, describeStep, sessionName } from '../../apps/broadcaster-desktop/ui/session-steps.js'

const ROW = {
  id: 7,
  state: 'sent',
  caught_ms: 125_400,
  speech_ms: 3_240,
  source: 'Le Seigneur soit avec vous.',
  translated: 'Pan z wami.',
  language: 'fr',
  stt_ms: 420,
  mt_ms: 0,
  tts_ms: 610,
  delay_ms: 2_950,
  note: '',
}

test('fragment pokazuje krok, język, teksty i tylko zmierzone czasy', () => {
  assert.deepEqual(describeStep(ROW), {
    label: 'Nadane',
    heading: '02:05 · mowa 3,2 s · francuski',
    source: 'Le Seigneur soit avec vous.',
    translated: 'Pan z wami.',
    details: 'Rozpoznanie 0,4 s · Głos 0,6 s · Opóźnienie 3,0 s',
  })
})

test('pominięty fragment mówi dlaczego', () => {
  const step = describeStep({ ...ROW, state: 'dropped', language: '', delay_ms: null, note: 'kolejka pełna' })
  assert.equal(step.label, 'Pominięte')
  assert.equal(step.heading, '02:05 · mowa 3,2 s')
  assert.match(step.details, /kolejka pełna$/)
})

test('każdy krok z Rust ma polską nazwę', () => {
  const rust = readFileSync(new URL('../../apps/broadcaster/src/session_log.rs', import.meta.url), 'utf8')
  const states = rust
    .split('pub enum State {')[1]
    .split('\n}')[0]
    .match(/^ {4}[A-Z][a-z]+(?=,)/gm)
    .map((name) => name.trim().toLowerCase())
  assert.equal(states.length, 10)
  for (const state of states) assert.notEqual(describeStep({ ...ROW, state }).label, state)
})

test('licznik kolejek nie liczy nadanych', () => {
  const rows = [
    'caught',
    'caught',
    'heard',
    'translated',
    'voiced',
    'playing',
    'sent',
    'silent',
    'dropped',
    'failed',
  ]
  assert.deepEqual(countSteps(rows.map((state) => ({ state }))), {
    recognition: 2,
    translation: 1,
    voice: 1,
    output: 2,
    lost: 2,
  })
})

test('nazwa dziennika ma 19 znaków, które przyjmuje Rust', () => {
  assert.equal(sessionName(new Date(2026, 0, 2, 3, 4, 5)), '2026-01-02_03-04-05')
})
