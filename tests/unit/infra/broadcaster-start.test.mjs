// Start transmisji w trybie lokalnym uruchamia najpierw silniki (#665): po ponownym
// otwarciu aplikacji albo po „Zatrzymaj” silniki nie działają, choć tryb jest zapisany.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const MAIN_JS = readFileSync(
  fileURLToPath(new URL('../../../apps/broadcaster-desktop/ui/main.js', import.meta.url)),
  'utf8',
)

/** Element zastępczy: przyjmuje dowolne pola i pamięta procedury obsługi zdarzeń. */
function fakeElement(overrides = {}) {
  const element = {
    dataset: {},
    style: {},
    value: '',
    textContent: '',
    handlers: {},
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener: (name, handler) => (element.handlers[name] = handler),
    setAttribute() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    replaceChildren() {},
    append() {},
    ...overrides,
  }
  element.parentElement ??= { classList: element.classList }
  return element
}

/** Uruchamia main.js, klika „Rozpocznij transmisję” i zwraca nazwy wywołanych komend. */
async function clickStart({ translation, enginesError = null }) {
  const elements = new Map()
  const get = (selector) => {
    if (!elements.has(selector)) elements.set(selector, fakeElement())
    return elements.get(selector)
  }
  const choice = { translation, distribution: 'server', audio_source: 'microphone' }
  elements.set(
    '#settings',
    fakeElement({
      querySelector: (selector) => {
        const name = /name="(\w+)"\]:checked/.exec(selector)?.[1]
        return name ? { value: choice[name] } : null
      },
    }),
  )
  const calls = []
  const invoke = async (command) => {
    calls.push(command)
    if (command === 'start_local_engines') {
      if (enginesError) throw enginesError
      return null
    }
    if (command === 'start_broadcast') return { state: 'live', mode: 'server' }
    throw 'komenda poza zakresem testu'
  }
  const document = {
    documentElement: fakeElement(),
    querySelector: get,
    querySelectorAll: () => [],
    createElement: () => fakeElement(),
    addEventListener() {},
  }
  const window = { __TAURI__: { core: { invoke } }, addEventListener() {}, confirm: () => true }
  vm.runInNewContext(MAIN_JS, {
    window,
    document,
    navigator: {},
    console,
    setInterval() {},
    setTimeout() {},
    clearInterval() {},
    clearTimeout() {},
    FormData: class {
      get = (name) => choice[name]
    },
  })
  await new Promise(setImmediate)
  calls.length = 0
  await get('#toggle-broadcast').handlers.click()
  return {
    calls: calls.filter((name) => name.startsWith('start_')),
    status: get('#status').textContent,
  }
}

test('tryb lokalny: silniki startują przed transmisją', async () => {
  const { calls } = await clickStart({ translation: 'machine_local' })
  assert.deepEqual(calls, ['start_local_engines', 'start_broadcast'])
})

test('tryb lokalny: błąd silników zatrzymuje start i trafia do statusu', async () => {
  const { calls, status } = await clickStart({
    translation: 'machine_local',
    enginesError: 'Brak modelu mt',
  })
  assert.deepEqual(calls, ['start_local_engines'])
  assert.equal(status, 'Brak modelu mt')
})

test('głos tłumacza: start nie dotyka silników', async () => {
  const { calls } = await clickStart({ translation: 'voice' })
  assert.deepEqual(calls, ['start_broadcast'])
})
