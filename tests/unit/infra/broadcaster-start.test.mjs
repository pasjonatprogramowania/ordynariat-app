// Start transmisji w trybie lokalnym uruchamia najpierw silniki (#665): po ponownym
// otwarciu aplikacji albo po „Zatrzymaj” silniki nie działają, choć tryb jest zapisany.
//
// main.js importuje online-stages.js, a vm.runInContext nie zna modułów ES:
// import jest wycinany, a online-stages.js idzie najpierw jako zwykły skrypt
// z eksportami przypisanymi do globalThis.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import {
  BROADCAST_BUSY_POLL_MS,
  BROADCAST_POLL_MS,
  describeBroadcastState,
} from '../../../apps/broadcaster-desktop/ui/broadcast-status.js'

const uiFile = (name) =>
  readFileSync(
    fileURLToPath(new URL(`../../../apps/broadcaster-desktop/ui/${name}`, import.meta.url)),
    'utf8',
  )

const ONLINE_STAGES_JS = uiFile('online-stages.js')
// vm nie zna modułów ES: oba lokalne importy main.js są wycinane, a ich eksporty
// trafiają do kontekstu (online-stages.js jako skrypt, broadcast-status.js wprost).
const MAIN_JS = uiFile('main.js')
  .replace(/^import[\s\S]*?from '\.\/broadcast-status\.js'\r?\n/, '')
  .replace(/^import[\s\S]*?from '\.\/online-stages\.js'\r?\n/, '')

const ONLINE_STAGES_SCRIPT = `${ONLINE_STAGES_JS.replace(/^export /gm, '')}
Object.assign(globalThis, {
  LANGUAGES, GEMINI_VOICES, STT_PROVIDERS, MT_PROVIDERS, TTS_PROVIDERS,
  effectiveStages, showsCustomStages, needsWorkersAccount, visibleKeyFields,
  visibleVoiceFields, voiceHint, needsReorder, settingsFromForm, formFromSettings,
})
`

/** Odczyty okna (pola i podglądy), które nie zmieniają transmisji ani ustawień. */
const READ_ONLY = ['get_pairing', 'get_preview']

/** Same dane bez prototypu: obiekty z kontekstu vm nie są równe literałom z testu. */
const plain = (value) => JSON.parse(JSON.stringify(value))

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
    closest: () => fakeElement(),
    querySelector: () => null,
    querySelectorAll: () => [],
    replaceChildren() {},
    append() {},
    ...overrides,
  }
  element.parentElement ??= { classList: element.classList }
  return element
}

/**
 * Uruchamia main.js z atrapami DOM i sterowalnym `invoke`.
 *
 * `saves`: wynik kolejnych wywołań `save_settings` (`ok`, `error` albo `pending`);
 * `validateError`: błąd komendy `validate_settings`; `checkError`: błąd `check_start`;
 * `enginesPending`: `start_local_engines` czeka, aż test wywoła `resolveEngines()`.
 */
async function createApp({
  translation = 'voice',
  live = false,
  enginesError = null,
  enginesPending = false,
  saves = [],
  validateError = null,
  checkError = null,
} = {}) {
  const choice = { translation, distribution: 'server', audio_source: 'microphone' }
  let controllerMode = 'server'
  let running = live
  const radios = {}
  const elements = new Map()
  const get = (selector) => {
    if (!elements.has(selector)) elements.set(selector, fakeElement())
    return elements.get(selector)
  }
  elements.set(
    '#settings',
    fakeElement({
      querySelector: (selector) => {
        const checked = /^input\[name="(\w+)"\]:checked$/.exec(selector)
        if (checked) return { value: choice[checked[1]] }
        const radio = /^input\[name="(\w+)"\]\[value="([\w-]+)"\]$/.exec(selector)
        if (!radio) return null
        const [, name, value] = radio
        radios[name] ??= {}
        return (radios[name][value] ??= {
          get checked() {
            return choice[name] === value
          },
          set checked(on) {
            if (on) choice[name] = value
          },
        })
      },
    }),
  )

  // Każde wywołanie z argumentami; `calls` to same nazwy komend w tej kolejności.
  const invocations = []
  const pendingSaves = []
  const pendingEngines = []
  let saveIndex = 0
  const invoke = async (command, args) => {
    invocations.push({ command, args })
    switch (command) {
      case 'save_settings': {
        const result = saves[saveIndex++] ?? 'ok'
        if (result === 'error') throw 'Formularz ma błąd'
        if (result === 'pending') {
          return new Promise((resolve, reject) => pendingSaves.push({ resolve, reject }))
        }
        return null
      }
      case 'validate_settings':
        if (validateError) throw validateError
        return null
      case 'check_start':
        if (checkError) throw checkError
        return null
      case 'start_local_engines':
        if (enginesPending) return new Promise((resolve) => pendingEngines.push(resolve))
        if (enginesError) throw enginesError
        return null
      case 'start_broadcast':
        running = true
        return { state: 'live', mode: controllerMode }
      case 'stop_broadcast':
        running = false
        return { state: 'stopped', mode: controllerMode }
      case 'switch_distribution':
        controllerMode = args.mode
        return { state: running ? 'live' : 'stopped', mode: controllerMode }
      case 'get_status':
        return { state: running ? 'live' : 'stopped', mode: controllerMode }
      case 'get_pairing':
        return { url: null, qr_svg: null }
      default:
        throw 'komenda poza zakresem testu'
    }
  }

  const document = {
    documentElement: fakeElement(),
    querySelector: get,
    querySelectorAll: () => [],
    createElement: () => fakeElement(),
    addEventListener() {},
  }
  const window = { __TAURI__: { core: { invoke } }, addEventListener() {}, confirm: () => true }
  const context = vm.createContext({
    window,
    document,
    navigator: {},
    console,
    BROADCAST_BUSY_POLL_MS,
    BROADCAST_POLL_MS,
    describeBroadcastState,
    setInterval() {},
    setTimeout() {},
    clearInterval() {},
    clearTimeout() {},
    FormData: class {
      get = (name) => choice[name]
    },
  })
  vm.runInContext(ONLINE_STAGES_SCRIPT, context)
  vm.runInContext(MAIN_JS, context)
  await new Promise(setImmediate)
  await new Promise(setImmediate)

  return {
    choice,
    invocations,
    get calls() {
      return invocations.map(({ command }) => command)
    },
    /** Pozycja w dzienniku: wywołania od tej pozycji to ich część po zaznaczeniu. */
    mark: () => invocations.length,
    /** Komendy wykonane od `mark` bez odczytów okna. */
    commandsSince: (mark) =>
      invocations
        .slice(mark)
        .map(({ command }) => command)
        .filter((name) => !READ_ONLY.includes(name)),
    /** Komendy wykonane od `mark` z ich argumentami, bez odczytów okna. */
    argsSince: (mark) => invocations.slice(mark).filter(({ command }) => !READ_ONLY.includes(command)),
    status: () => get('#status').textContent,
    state: () => get('#broadcast-state').dataset.state,
    change: (name) => get('#settings').handlers.change({ target: { name } }),
    click: () => get('#toggle-broadcast').handlers.click(),
    startCalls: () => invocations.map(({ command }) => command).filter((name) => name.startsWith('start_')),
    resolveSave: () => pendingSaves.shift()?.resolve(),
    rejectSave: (error) => pendingSaves.shift()?.reject(error),
    resolveEngines: () => pendingEngines.shift()?.(),
  }
}

test('tryb lokalny: silniki startują przed transmisją', async () => {
  const app = await createApp({ translation: 'machine_local' })
  await app.click()
  assert.deepEqual(app.startCalls(), ['start_local_engines', 'start_broadcast'])
})

test('tryb lokalny: błąd silników zatrzymuje start i trafia do statusu', async () => {
  const app = await createApp({ translation: 'machine_local', enginesError: 'Brak modelu mt' })
  await app.click()
  assert.deepEqual(app.startCalls(), ['start_local_engines'])
  assert.equal(app.status(), 'Brak modelu mt')
})

test('głos tłumacza: start nie dotyka silników', async () => {
  const app = await createApp({ translation: 'voice' })
  await app.click()
  assert.deepEqual(app.startCalls(), ['start_broadcast'])
})

test('start czeka na trwający zapis', async () => {
  const app = await createApp({ translation: 'voice', saves: ['pending'] })
  const saving = app.change('app_url')
  await new Promise(setImmediate)
  const starting = app.click()
  await new Promise(setImmediate)
  assert.deepEqual(app.startCalls(), [], 'start przed końcem zapisu')
  app.resolveSave()
  await saving
  await starting
  assert.deepEqual(app.startCalls(), ['start_broadcast'])
})

test('odrzucony zapis z wciąż błędnym formularzem nie startuje i pokazuje błąd', async () => {
  const app = await createApp({ translation: 'voice', saves: ['error', 'error'] })
  await app.change('app_url')
  assert.equal(app.status(), 'Formularz ma błąd')
  await app.click()
  assert.deepEqual(app.startCalls(), [])
  assert.equal(app.status(), 'Formularz ma błąd')
  assert.equal(
    app.calls.filter((name) => name === 'save_settings').length,
    2,
    'start ponawia zapis, zamiast milczeć',
  )
})

test('po usunięciu przyczyny Start działa', async () => {
  const app = await createApp({ translation: 'voice', saves: ['error', 'ok'] })
  await app.change('app_url')
  assert.equal(app.status(), 'Formularz ma błąd')
  await app.click()
  assert.deepEqual(app.startCalls(), ['start_broadcast'])
})

test('tryb lokalny: zapis odrzucony w czasie startu silników nie startuje transmisji', async () => {
  const app = await createApp({
    translation: 'machine_local',
    enginesPending: true,
    saves: ['error', 'error'],
  })
  const starting = app.click()
  await new Promise(setImmediate)
  // Formularz edytowany podczas startu silników: zapis zostaje odrzucony.
  await app.change('app_url')
  app.resolveEngines()
  await starting
  assert.deepEqual(app.startCalls(), ['start_local_engines'], 'transmisja mimo odrzuconego zapisu')
  assert.equal(app.status(), 'Formularz ma błąd')
})

test('odmowa walidacji przy zmianie trybu nie zatrzymuje transmisji', async () => {
  const refusal = 'Inworld: to wygląda na klucz API, a nie nazwę głosu.'
  const app = await createApp({ translation: 'voice', live: true, validateError: refusal })
  app.choice.distribution = 'tunnel'
  await app.change('distribution')
  assert.equal(app.choice.distribution, 'server', 'przywrócony poprzedni wybór')
  assert.ok(!app.calls.includes('stop_broadcast'), 'transmisja zatrzymana mimo odmowy')
  assert.ok(!app.calls.includes('start_broadcast'), 'restart mimo odmowy')
  assert.equal(app.status(), refusal)
})

test('sprawdzenie startu odrzucone przy zmianie trybu na żywo: transmisja bez zmian, błąd widoczny', async () => {
  const refusal = 'Brakuje: klucz Gemini (rozpoznawanie mowy, tłumaczenie, synteza mowy).'
  const app = await createApp({ translation: 'voice', live: true, checkError: refusal })
  const mark = app.mark()
  app.choice.distribution = 'tunnel'
  await app.change('distribution')
  assert.deepEqual(app.commandsSince(mark), ['validate_settings', 'check_start', 'get_status'])
  assert.equal(app.choice.distribution, 'server', 'radio wraca do trybu transmisji')
  assert.equal(app.status(), refusal)
  assert.equal(app.state(), 'live')
})

test('zmiana trybu na żywo: sprawdzenie, zatrzymanie, zmiana trybu, zapis i start', async () => {
  const app = await createApp({ translation: 'voice', live: true })
  const mark = app.mark()
  app.choice.distribution = 'tunnel'
  await app.change('distribution')
  const sent = app.argsSince(mark)
  assert.deepEqual(
    sent.map(({ command }) => command),
    [
      'validate_settings',
      'check_start',
      'stop_broadcast',
      'switch_distribution',
      'save_settings',
      'start_broadcast',
    ],
  )
  const [validated, checked, , switched, saved, started] = sent
  assert.equal(validated.args.settings.distribution, 'tunnel')
  assert.deepEqual(plain(checked.args), { settings: plain(validated.args.settings), mode: 'tunnel' })
  assert.deepEqual(plain(switched.args), { mode: 'tunnel' })
  assert.deepEqual(plain(saved.args.settings), plain(validated.args.settings))
  assert.deepEqual(plain(started.args), { mode: 'tunnel', cloudflaredBin: null })
  assert.equal(app.state(), 'live')
})

test('zapis odrzucony po zatrzymaniu: błąd widoczny, stan odświeżony, transmisja nie startuje', async () => {
  const app = await createApp({ translation: 'voice', live: true, saves: ['error', 'error'] })
  const mark = app.mark()
  app.choice.distribution = 'tunnel'
  await app.change('distribution')
  assert.deepEqual(app.commandsSince(mark), [
    'validate_settings',
    'check_start',
    'stop_broadcast',
    'switch_distribution',
    'save_settings',
    'save_settings',
    'get_status',
  ])
  assert.equal(app.status(), 'Formularz ma błąd')
  assert.equal(app.state(), 'stopped', 'badge pokazuje stan z kontrolera')
  assert.equal(app.choice.distribution, 'tunnel', 'radio pokazuje tryb z kontrolera')
})
