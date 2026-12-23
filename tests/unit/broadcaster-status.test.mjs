import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  BROADCAST_BUSY_POLL_MS,
  BROADCAST_POLL_MS,
  describeBroadcastState,
  isBroadcastActive,
} from '../../apps/broadcaster-desktop/ui/broadcast-status.js'

const UI_DIR = new URL('../../apps/broadcaster-desktop/ui/', import.meta.url)
const MAIN_JS = readFileSync(fileURLToPath(new URL('main.js', UI_DIR)), 'utf8')
const INDEX_HTML = readFileSync(fileURLToPath(new URL('index.html', UI_DIR)), 'utf8')
const BROADCAST_RS = readFileSync(
  fileURLToPath(new URL('../../apps/broadcaster-desktop/src-tauri/src/broadcast.rs', import.meta.url)),
  'utf8',
)

// Niezależna tabela oczekiwań (oracle), nie import z modułu.
const STATUS = {
  state: 'stopped',
  mode: 'server',
  tunnel_url: null,
  listeners: 0,
  error: null,
  warning: null,
}

const TONES = ['neutral', 'busy', 'live', 'warning', 'error']
const ACTIONS = ['start', 'stop', 'none']

const TABLE = [
  {
    name: 'zatrzymane',
    status: { ...STATUS },
    label: 'Zatrzymane',
    tone: 'neutral',
    message: '',
    buttonLabel: 'Rozpocznij transmisję',
    buttonAction: 'start',
    isBusy: false,
  },
  {
    name: 'łączenie',
    status: { ...STATUS, state: 'connecting' },
    label: 'Łączenie…',
    tone: 'busy',
    message: '',
    buttonLabel: 'Anuluj',
    buttonAction: 'stop',
    isBusy: true,
  },
  {
    name: 'na żywo',
    status: { ...STATUS, state: 'live', tunnel_url: 'https://tunel.example.org/live', listeners: 3 },
    label: 'Na żywo',
    tone: 'live',
    message: '',
    buttonLabel: 'Zatrzymaj transmisję',
    buttonAction: 'stop',
    isBusy: false,
  },
  {
    name: 'na żywo z ostrzeżeniem',
    status: { ...STATUS, state: 'live', warning: 'Tunel przestał działać.' },
    label: 'Na żywo – uwaga',
    tone: 'warning',
    message: 'Tunel przestał działać.',
    buttonLabel: 'Zatrzymaj transmisję',
    buttonAction: 'stop',
    isBusy: false,
  },
  {
    name: 'błąd',
    status: { ...STATUS, state: 'error', error: 'Brak mikrofonu.' },
    label: 'Błąd',
    tone: 'error',
    message: 'Brak mikrofonu.',
    buttonLabel: 'Spróbuj ponownie',
    buttonAction: 'start',
    isBusy: false,
  },
]

for (const row of TABLE) {
  test(`stan: ${row.name}`, () => {
    const view = describeBroadcastState(row.status)
    assert.equal(view.label, row.label)
    assert.equal(view.tone, row.tone)
    assert.equal(view.message, row.message)
    assert.equal(view.buttonLabel, row.buttonLabel)
    assert.equal(view.buttonAction, row.buttonAction)
    assert.equal(view.isBusy, row.isBusy)
    assert.ok(TONES.includes(view.tone))
    assert.ok(ACTIONS.includes(view.buttonAction))
  })
}

test('nieznany stan to błąd z czytelnym tekstem, nigdy „na żywo”', () => {
  const view = describeBroadcastState({ ...STATUS, state: 'paused' })
  assert.equal(view.tone, 'error')
  assert.notEqual(view.label, 'Na żywo')
  assert.notEqual(view.buttonAction, 'none')
  assert.match(view.message, /paused/)
  assert.equal(view.isBusy, false)
})

test('błąd bez opisu dostaje czytelny komunikat', () => {
  const view = describeBroadcastState({ ...STATUS, state: 'error', error: null })
  assert.equal(view.tone, 'error')
  assert.ok(view.message.length > 0)
})

test('ostrzeżenie liczy się tylko przy działającej transmisji', () => {
  const stopped = describeBroadcastState({ ...STATUS, warning: 'Ostrzeżenie.' })
  assert.equal(stopped.message, '')
  assert.equal(stopped.tone, 'neutral')

  const failed = describeBroadcastState({
    ...STATUS,
    state: 'error',
    error: 'Błąd.',
    warning: 'Ostrzeżenie.',
  })
  assert.equal(failed.message, 'Błąd.')
})

test('puste i brakujące pola nie wywracają opisu', () => {
  for (const status of [null, undefined, {}, { ...STATUS, state: null, error: null, warning: null }]) {
    const view = describeBroadcastState(status)
    assert.ok(TONES.includes(view.tone), String(status))
    assert.ok(ACTIONS.includes(view.buttonAction), String(status))
    assert.notEqual(view.tone, 'live', String(status))
    assert.ok(view.label.length > 0)
    assert.equal(typeof view.message, 'string')
  }
})

test('aktywna transmisja: tylko zatrzymanie i błąd znaczą brak', () => {
  assert.equal(isBroadcastActive({ ...STATUS }), false)
  assert.equal(isBroadcastActive({ ...STATUS, state: 'error', error: 'Brak mikrofonu.' }), false)
  assert.equal(isBroadcastActive({ ...STATUS, state: 'connecting' }), true)
  assert.equal(isBroadcastActive({ ...STATUS, state: 'live' }), true)
  // Nieznany stan: bezpieczniej uznać transmisję za aktywną.
  assert.equal(isBroadcastActive({ ...STATUS, state: 'paused' }), true)
  assert.equal(isBroadcastActive(null), true)
})

test('odpytywanie: krótko przy łączeniu, normalnie w pozostałych stanach', () => {
  assert.equal(describeBroadcastState({ ...STATUS, state: 'connecting' }).nextPollMs, 500)
  for (const state of ['stopped', 'live', 'error', 'paused']) {
    assert.equal(describeBroadcastState({ ...STATUS, state }).nextPollMs, BROADCAST_POLL_MS)
  }
  assert.ok(BROADCAST_BUSY_POLL_MS < BROADCAST_POLL_MS)
  assert.ok(BROADCAST_POLL_MS >= 1000)
})

test('każdy identyfikator z document.querySelector(„#…”) w main.js istnieje w index.html', () => {
  const ids = [...MAIN_JS.matchAll(/document\.querySelector\('#([\w-]+)/g)].map((match) => match[1])
  assert.ok(ids.length > 0, 'brak zapytań o identyfikatory w main.js')
  for (const id of ids) {
    assert.match(INDEX_HTML, new RegExp(`id="${id}"`), `brak #${id} w index.html`)
  }
})

/** Pola `pub` struktury z broadcast.rs (źródło prawdy kształtu statusu i podglądu). */
function rustStructFields(source, name) {
  const block = new RegExp(`pub struct ${name} \\{([\\s\\S]*?)\\n\\}`).exec(source)
  assert.ok(block, `brak struktury ${name} w broadcast.rs`)
  return [...block[1].matchAll(/^\s*pub (\w+):/gm)].map((match) => match[1])
}

/** Nazwy pól czytanych z zmiennej w JS (`x.pole`, `x?.pole`). */
function fieldsRead(source, variable) {
  const pattern = new RegExp(`\\b${variable}\\??\\.(\\w+)`, 'g')
  return [...new Set([...source.matchAll(pattern)].map((match) => match[1]))]
}

test('main.js czyta tylko pola, które istnieją w BroadcastStatus/BroadcastPreview', () => {
  const statusFields = rustStructFields(BROADCAST_RS, 'BroadcastStatus')
  const previewFields = rustStructFields(BROADCAST_RS, 'BroadcastPreview')
  assert.ok(statusFields.includes('state'))
  assert.ok(previewFields.includes('dropped'))
  assert.equal(statusFields.includes('queued'), false)
  assert.equal(previewFields.includes('queued'), false)

  const statusRead = fieldsRead(MAIN_JS, 'broadcast')
  assert.ok(statusRead.includes('state'), 'main.js nie czyta stanu transmisji')
  for (const field of statusRead) {
    assert.ok(statusFields.includes(field), `main.js czyta BroadcastStatus.${field}, którego nie ma w Rust`)
  }

  const previewRead = fieldsRead(MAIN_JS, 'preview')
  assert.ok(previewRead.length > 0, 'main.js nie czyta podglądu')
  for (const field of previewRead) {
    assert.ok(previewFields.includes(field), `main.js czyta BroadcastPreview.${field}, którego nie ma w Rust`)
  }
  assert.equal(previewRead.includes('queued'), false)
})

test('liczniki podglądu mają polskie etykiety, a usunięte elementy nie wracają', () => {
  assert.match(INDEX_HTML, /Błędy wysyłki <strong id="stat-failed">/)
  assert.match(INDEX_HTML, /Pominięte porcje <strong id="stat-dropped">/)
  assert.equal(INDEX_HTML.includes('stat-queued'), false)
  assert.equal(MAIN_JS.includes('stat-queued'), false)
  assert.equal(INDEX_HTML.includes('w budowie (#583)'), false)
})
