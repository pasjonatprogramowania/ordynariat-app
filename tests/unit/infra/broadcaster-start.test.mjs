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
  isBroadcastActive,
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

/** Dopuszcza zadania harnessu (zdarzenie close, odpowiedzi invoke). */
const settle = () => new Promise((resolve) => setImmediate(resolve))

/**
 * Okno `<dialog>` jak w przeglądarce: `close(wartość)` ustawia `returnValue`, a samo `close()`
 * (np. Escape) zostawia poprzednią wartość. Zdarzenie `close` przychodzi osobnym zadaniem.
 */
function fakeDialog() {
  const dialog = fakeElement({
    open: false,
    returnValue: '',
    showModal() {
      if (dialog.open) throw new Error('okno otwarte dwa razy')
      dialog.open = true
    },
    close(value) {
      if (!dialog.open) return
      dialog.open = false
      if (value !== undefined) dialog.returnValue = value
      setImmediate(() => dialog.handlers.close?.())
    },
  })
  return dialog
}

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
 * `statusError`: błąd komendy `get_status` po otwarciu aplikacji;
 * `saves`: wynik kolejnych wywołań `save_settings` (`ok`, `error` albo `pending`);
 * `validateError`: błąd komendy `validate_settings`; `checkError`: błąd `check_start`;
 * `switchError`: błąd komendy `switch_distribution` (tryb kontrolera bez zmian);
 * `enginesPending`: `start_local_engines` czeka, aż test wywoła `resolveEngines()`;
 * `state`: początkowy stan kontrolera (`connecting` przed `live`); `startError`: błąd `start_broadcast`;
 * `mode`: początkowy tryb kontrolera (domyślnie `server`, jak `Session::new` w Rust);
 * `saved`: tryb zapisany na dysku, który wczytuje `load_settings`.
 */
async function createApp({
  translation = 'voice',
  live = false,
  state = null,
  mode = 'server',
  saved = 'server',
  enginesError = null,
  enginesPending = false,
  saves = [],
  statusError = null,
  startError = null,
  startPending = false,
  validateError = null,
  checkError = null,
  switchError = null,
} = {}) {
  const choice = { translation, distribution: 'server', audio_source: 'microphone' }
  let controllerMode = mode
  // Ustawienia na dysku: zmienia je tylko udany zapis.
  let savedDistribution = saved
  let controllerState = state ?? (live ? 'live' : 'stopped')
  let ready = false
  let focused = null
  let activeElement = null
  const radios = {}
  const elements = new Map()
  elements.set('#distribution-dialog', fakeDialog())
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
          focus() {
            focused = value
            activeElement = radios[name][value]
          },
        })
      },
    }),
  )

  // Każde wywołanie z argumentami; `calls` to same nazwy komend w tej kolejności.
  const invocations = []
  const pendingSaves = []
  const pendingEngines = []
  const pendingStarts = []
  const statusAnswers = []
  const pendingStatuses = []
  let saveIndex = 0
  const invoke = async (command, args) => {
    invocations.push({ command, args })
    switch (command) {
      case 'load_settings':
        return {
          audio_source: choice.audio_source,
          translation: choice.translation,
          distribution: savedDistribution,
        }
      case 'save_settings': {
        const result = saves[saveIndex++] ?? 'ok'
        if (result === 'error') throw 'Formularz ma błąd'
        if (result === 'pending') {
          return new Promise((resolve, reject) =>
            pendingSaves.push({
              resolve: () => {
                savedDistribution = args.settings.distribution
                resolve()
              },
              reject,
            }),
          )
        }
        savedDistribution = args.settings.distribution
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
        // Jak `begin_start` w Rust: tryb sesji zmienia się przed sprawdzeniem startu,
        // więc błąd startu zostawia w kontrolerze wybrany tryb.
        controllerMode = args.mode
        if (startError) throw startError
        if (startPending) {
          // Wolny start: stan „łączenie” jest widoczny od razu, a odpowiedź przychodzi później.
          controllerState = 'connecting'
          return new Promise((resolve, reject) => pendingStarts.push({ resolve, reject }))
        }
        controllerState = 'live'
        return { state: 'live', mode: controllerMode }
      case 'stop_broadcast':
        controllerState = 'stopped'
        return { state: 'stopped', mode: controllerMode }
      case 'switch_distribution':
        if (switchError) throw switchError
        controllerMode = args.mode
        return { state: controllerState, mode: controllerMode }
      case 'get_status': {
        if (statusError && ready) throw statusError
        // Kolejka odpowiedzi: test steruje tym, co widzi okno (także późną odpowiedzią).
        const answer = statusAnswers.shift()
        if (answer === 'pending') return new Promise((resolve) => pendingStatuses.push(resolve))
        if (answer) return answer
        return { state: controllerState, mode: controllerMode }
      }
      case 'get_pairing':
        return { url: null, qr_svg: null }
      default:
        throw 'komenda poza zakresem testu'
    }
  }

  const document = {
    documentElement: fakeElement(),
    get activeElement() {
      return activeElement
    },
    querySelector: get,
    querySelectorAll: () => [],
    createElement: () => fakeElement(),
    addEventListener() {},
  }
  const window = {
    __TAURI__: { core: { invoke } },
    addEventListener() {},
    // Natywne okno jest zakazane: gdyby kod po nie sięgnął, test się przerwie.
    confirm: () => {
      throw new Error('window.confirm nie powinno być używane')
    },
  }
  // Zegar pod kontrolą testu: odpytanie stanu rusza dopiero, gdy test wywoła fireTimer().
  let nextTimerId = 1
  const timers = new Map()
  const context = vm.createContext({
    window,
    document,
    navigator: {},
    console,
    BROADCAST_BUSY_POLL_MS,
    BROADCAST_POLL_MS,
    describeBroadcastState,
    isBroadcastActive,
    setInterval() {},
    setTimeout(fn, delay) {
      const id = nextTimerId++
      timers.set(id, { fn, delay })
      return id
    },
    clearInterval() {},
    clearTimeout(id) {
      timers.delete(id)
    },
    FormData: class {
      get = (name) => choice[name]
    },
  })
  vm.runInContext(ONLINE_STAGES_SCRIPT, context)
  vm.runInContext(MAIN_JS, context)
  await new Promise(setImmediate)
  await new Promise(setImmediate)
  ready = true

  return {
    choice,
    invocations,
    get calls() {
      return invocations.map(({ command }) => command)
    },
    /** Tryb zapisany na dysku: wczytany albo z ostatniego udanego zapisu. */
    saved: () => savedDistribution,
    /** Tryb, który naprawdę trzyma kontroler (zmienia go tylko start i `switch_distribution`). */
    mode: () => controllerMode,
    /** Tryb podany w ostatnim `get_pairing`: kod parowania idzie za wybranym trybem. */
    pairingMode: () => invocations.filter(({ command }) => command === 'get_pairing').at(-1)?.args?.mode,
    /** Czy pole adresu tunelu jest ukryte. */
    tunnelHidden: () => get('#tunnel-box').hidden === true,
    /** Adres tunelu pokazany w oknie. */
    tunnelValue: () => get('#tunnel-url').value,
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
    /** Odpowiedź wolnego startu: udana (domyślnie „na żywo”) albo odrzucona. */
    resolveStart: (status = { state: 'live', mode: controllerMode }) =>
      pendingStarts.shift()?.resolve(status),
    rejectStart: (error) => pendingStarts.shift()?.reject(error),
    buttonText: () => get('#toggle-broadcast').textContent,
    dialogOpen: () => get('#distribution-dialog').open,
    dialogText: () => get('#distribution-dialog-text').textContent,
    confirmDialog: () => clickButton(get('#distribution-dialog-confirm'), '„Zmień tryb”'),
    cancelDialog: () => clickButton(get('#distribution-dialog-cancel'), '„Anuluj”'),
    escapeDialog: () => get('#distribution-dialog').close(),
    focused: () => focused,
    /** Operator przechodzi do innego pola. */
    focusElsewhere: () => {
      focused = 'inne pole'
      activeElement = fakeElement()
    },
    /** Webview bez obsługi `<dialog>` (stary macOS). */
    breakDialog: () => {
      get('#distribution-dialog').showModal = () => {
        throw new Error('showModal is not a function')
      }
    },
    toggleDisabled: () => get('#toggle-broadcast').disabled === true,
    /** Transmisja kończy się po stronie kontrolera, gdy okno jest otwarte. */
    endBroadcast: () => {
      controllerState = 'stopped'
    },
    /** Następna odpowiedź `get_status`: obiekt stanu albo `pending` (czeka na resolveStatus). */
    queueStatus: (answer) => statusAnswers.push(answer),
    resolveStatus: (status) => pendingStatuses.shift()?.(status),
    /** Uruchamia pierwszy zaplanowany zegar (odpytanie stanu) i go usuwa. */
    fireTimer: () => {
      const entry = timers.entries().next()
      if (entry.done) return false
      const [id, timer] = entry.value
      timers.delete(id)
      timer.fn()
      return true
    },
    timerCount: () => timers.size,
  }
}

/** Klik w przycisk okna; brak obsługi kończy test czytelnym komunikatem. */
function clickButton(button, label) {
  assert.ok(button.handlers.click, `brak obsługi przycisku ${label}`)
  return button.handlers.click()
}

/** Zmiana trybu w transmisji: obietnica kończy się dopiero po odpowiedzi w oknie. */
function requestLiveSwitch(app, mode) {
  app.choice.distribution = mode
  const changing = app.change('distribution')
  changing.catch(() => {}) // błąd wraca przy await w teście, bez nieobsłużonej obietnicy
  return changing
}

/** Transmisja trwa, a „Zatrzymaj” jest dostępne i ją zatrzymuje. */
async function assertStopWorks(app) {
  assert.equal(app.state(), 'live', 'transmisja trwa')
  assert.equal(app.toggleDisabled(), false, '„Zatrzymaj” zablokowane')
  const mark = app.mark()
  await app.click()
  assert.equal(app.commandsSince(mark)[0], 'stop_broadcast', '„Zatrzymaj” nic nie robi')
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
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  app.confirmDialog()
  await changing
  assert.equal(app.choice.distribution, 'server', 'przywrócony poprzedni wybór')
  assert.ok(!app.calls.includes('stop_broadcast'), 'transmisja zatrzymana mimo odmowy')
  assert.ok(!app.calls.includes('start_broadcast'), 'restart mimo odmowy')
  assert.equal(app.status(), refusal)
})

test('sprawdzenie startu odrzucone przy zmianie trybu na żywo: transmisja bez zmian, błąd widoczny', async () => {
  const refusal = 'Brakuje: klucz Gemini (rozpoznawanie mowy, tłumaczenie, synteza mowy).'
  const app = await createApp({ translation: 'voice', live: true, checkError: refusal })
  const mark = app.mark()
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  app.confirmDialog()
  await changing
  assert.deepEqual(app.commandsSince(mark), ['get_status', 'validate_settings', 'check_start', 'get_status'])
  assert.equal(app.choice.distribution, 'server', 'radio wraca do trybu transmisji')
  assert.equal(app.focused(), 'server', 'fokus wraca do trybu transmisji')
  assert.equal(app.status(), refusal)
  assert.equal(app.state(), 'live')
})

test('zmiana trybu na żywo: sprawdzenie, zatrzymanie, zmiana trybu, zapis i start', async () => {
  const app = await createApp({ translation: 'voice', live: true })
  const mark = app.mark()
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  assert.equal(app.dialogOpen(), true, 'zmiana bez okna potwierdzenia')
  assert.equal(
    app.dialogText(),
    'Zmiana trybu zatrzyma transmisję na 1–2 s i uruchomi ją ponownie. Kontynuować?',
  )
  assert.deepEqual(app.commandsSince(mark), [], 'przed odpowiedzią w oknie nic nie jest wywoływane')
  app.confirmDialog()
  await changing
  assert.equal(app.dialogOpen(), false, 'okno zamknięte po potwierdzeniu')
  const sent = app.argsSince(mark)
  assert.deepEqual(
    sent.map(({ command }) => command),
    [
      'get_status',
      'validate_settings',
      'check_start',
      'stop_broadcast',
      'switch_distribution',
      'save_settings',
      'start_broadcast',
    ],
  )
  const [, validated, checked, , switched, saved, started] = sent
  assert.equal(validated.args.settings.distribution, 'tunnel')
  assert.deepEqual(plain(checked.args), { settings: plain(validated.args.settings), mode: 'tunnel' })
  assert.deepEqual(plain(switched.args), { mode: 'tunnel' })
  assert.deepEqual(plain(saved.args.settings), plain(validated.args.settings))
  assert.deepEqual(plain(started.args), { mode: 'tunnel', cloudflaredBin: null })
  assert.equal(app.state(), 'live')
  assert.equal(app.focused(), 'tunnel', 'fokus na wybranym trybie')
})

test('zapis odrzucony po zatrzymaniu: błąd widoczny, stan odświeżony, transmisja nie startuje', async () => {
  const app = await createApp({ translation: 'voice', live: true, saves: ['error', 'error'] })
  const mark = app.mark()
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  app.confirmDialog()
  await changing
  assert.deepEqual(app.commandsSince(mark), [
    'get_status',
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
  assert.equal(app.choice.distribution, 'server', 'radio pokazuje tryb naprawdę zapisany')
})

test('Anuluj: tryb wraca do aktywnego, fokus na jego przełączniku, nic nie jest wywoływane', async () => {
  const app = await createApp({ translation: 'voice', live: true })
  const mark = app.mark()
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  app.cancelDialog()
  await changing
  assert.equal(app.dialogOpen(), false, 'okno zamknięte')
  assert.deepEqual(app.commandsSince(mark), [], 'anulowanie nic nie wywołuje')
  assert.equal(app.choice.distribution, 'server', 'przywrócony tryb aktywny')
  assert.equal(app.focused(), 'server', 'fokus na przełączniku trybu aktywnego')
  await assertStopWorks(app)
})

test('Escape (samo zdarzenie close, bez przycisku) działa jak „Anuluj”', async () => {
  const app = await createApp({ translation: 'voice', live: true })
  const mark = app.mark()
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  app.escapeDialog()
  await changing
  assert.deepEqual(app.commandsSince(mark), [], 'Escape nic nie wywołuje')
  assert.equal(app.choice.distribution, 'server', 'przywrócony tryb aktywny')
  assert.equal(app.focused(), 'server', 'fokus na przełączniku trybu aktywnego')
  await assertStopWorks(app)
})

test('Escape po wcześniejszym „Zmień tryb” nadal znaczy nie (wynik poprzedniego okna nie zostaje)', async () => {
  const app = await createApp({ translation: 'voice', live: true })
  const first = requestLiveSwitch(app, 'tunnel')
  await settle()
  app.confirmDialog()
  await first
  assert.equal(app.choice.distribution, 'tunnel', 'pierwsza zmiana wykonana')
  const mark = app.mark()
  const second = requestLiveSwitch(app, 'server')
  await settle()
  app.escapeDialog()
  await second
  assert.deepEqual(app.commandsSince(mark), [], 'Escape uruchomił zmianę')
  assert.equal(app.choice.distribution, 'tunnel', 'przywrócony tryb aktywny')
  assert.equal(app.focused(), 'tunnel', 'fokus na przełączniku trybu aktywnego')
})

test('transmisja zakończyła się przy otwartym oknie: po „Zmień tryb” nic nie startuje, zapisany jest tylko wybór', async () => {
  const app = await createApp({ translation: 'voice', live: true })
  const mark = app.mark()
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  app.endBroadcast()
  app.confirmDialog()
  await changing
  assert.deepEqual(app.commandsSince(mark), ['get_status', 'save_settings'])
  const saved = app.argsSince(mark).find(({ command }) => command === 'save_settings')
  assert.equal(saved.args.settings.distribution, 'tunnel', 'wybór zapisany')
  assert.equal(app.choice.distribution, 'tunnel', 'radio pokazuje wybór')
  assert.equal(app.focused(), 'tunnel', 'fokus na wybranym trybie')
  assert.equal(app.state(), 'stopped', 'stan z kontrolera, nie „Na żywo”')
})

test('zmiana trybu w trakcie łączenia pyta o potwierdzenie i wykonuje sekwencję', async () => {
  const app = await createApp({ translation: 'voice', state: 'connecting' })
  assert.equal(app.state(), 'connecting')
  const mark = app.mark()
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  assert.equal(app.dialogOpen(), true, 'łączenie bez okna potwierdzenia')
  app.confirmDialog()
  await changing
  assert.deepEqual(app.commandsSince(mark), [
    'get_status',
    'validate_settings',
    'check_start',
    'stop_broadcast',
    'switch_distribution',
    'save_settings',
    'start_broadcast',
  ])
  assert.equal(app.state(), 'live')
  assert.ok(app.timerCount() > 0, 'odpytywanie nie wznowione po sekwencji')
})

test('późna odpowiedź odpytania nie nadpisuje stanu przed zmianą trybu', async () => {
  const app = await createApp({ translation: 'voice', live: true })
  app.queueStatus('pending')
  app.fireTimer()
  await settle()
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  app.queueStatus('pending')
  app.confirmDialog()
  await settle()
  // Stara odpowiedź odpytania przychodzi, gdy nowe odpytanie jeszcze czeka.
  app.resolveStatus({ state: 'stopped', mode: 'server' })
  await settle()
  assert.equal(app.state(), 'live', 'stara odpowiedź nadpisała stan')
  assert.equal(app.choice.distribution, 'tunnel', 'stara odpowiedź przestawiła tryb')
  app.resolveStatus({ state: 'live', mode: 'server' })
  await changing
})

test('klik w Start/Stop w trakcie sekwencji zmiany trybu nic nie robi', async () => {
  const app = await createApp({ translation: 'voice', live: true, saves: ['pending'] })
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  app.confirmDialog()
  await settle()
  await settle()
  assert.equal(app.calls.at(-1), 'save_settings', 'sekwencja czeka na zapis')
  const mark = app.mark()
  const timers = app.timerCount()
  await app.click()
  await app.click()
  assert.deepEqual(app.commandsSince(mark), [])
  assert.equal(app.timerCount(), timers, 'ignorowany klik zatrzymał odpytywanie')
  app.resolveSave()
  await changing
})

test('nieudany start po zmianie trybu: błąd widoczny, przycisk znów działa', async () => {
  const app = await createApp({ translation: 'voice', live: true, startError: 'Brak mikrofonu' })
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  app.confirmDialog()
  await changing
  assert.equal(app.status(), 'Brak mikrofonu')
  assert.equal(app.state(), 'stopped')
  assert.equal(app.toggleDisabled(), false, 'przycisk został zablokowany')
  const mark = app.mark()
  await app.click()
  assert.ok(app.commandsSince(mark).includes('start_broadcast'), 'przycisk nie startuje ponownie')
})

test('zmiana trybu po zakończeniu transmisji błędem: tylko zapis wyboru', async () => {
  const app = await createApp({ translation: 'voice', live: true })
  const mark = app.mark()
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  app.queueStatus({ state: 'error', error: 'Brak mikrofonu.', mode: 'server' })
  app.confirmDialog()
  await changing
  assert.deepEqual(app.commandsSince(mark), ['get_status', 'save_settings'])
  assert.equal(app.choice.distribution, 'tunnel')
  assert.equal(app.state(), 'error')
})

test('druga zmiana i Start/Stop w trakcie pytania nie uruchamiają drugiej zmiany', async () => {
  const app = await createApp({ translation: 'voice', live: true })
  const mark = app.mark()
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  app.choice.distribution = 'server'
  await app.change('distribution')
  assert.equal(app.choice.distribution, 'tunnel', 'wybór wraca do tego, o który pytamy')
  await app.click()
  assert.deepEqual(app.commandsSince(mark), [], 'druga zmiana albo Start/Stop coś wywołały')
  assert.equal(app.toggleDisabled(), true, 'Start/Stop wyłączony na czas zmiany trybu')
  app.confirmDialog()
  await changing
  assert.equal(app.toggleDisabled(), false, 'Start/Stop znów dostępny po zmianie')
  const sent = app.argsSince(mark)
  assert.equal(sent.filter(({ command }) => command === 'stop_broadcast').length, 1)
  assert.equal(sent.filter(({ command }) => command === 'switch_distribution').length, 1)
  assert.equal(sent.find(({ command }) => command === 'switch_distribution').args.mode, 'tunnel')
  assert.equal(app.state(), 'live')
})

test('błąd odczytu stanu w trakcie zmiany nie blokuje „Zatrzymaj”', async () => {
  const app = await createApp({ translation: 'voice', live: true, statusError: 'Brak odpowiedzi' })
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  app.confirmDialog()
  await assert.rejects(changing, (error) => error === 'Brak odpowiedzi')
  assert.equal(app.status(), 'Brak odpowiedzi')
  await assertStopWorks(app)
})

test('okno nie daje się otworzyć: tryb bez zmian, komunikat, „Zatrzymaj” działa', async () => {
  const app = await createApp({ translation: 'voice', live: true })
  app.breakDialog()
  const mark = app.mark()
  await requestLiveSwitch(app, 'tunnel')
  assert.deepEqual(app.commandsSince(mark), [], 'zmiana bez pytania')
  assert.equal(app.choice.distribution, 'server', 'przywrócony tryb aktywny')
  assert.match(app.status(), /Tryb bez zmian/)
  await assertStopWorks(app)
})

test('w trakcie sekwencji po „Zmień tryb” druga zmiana i Start/Stop nic nie robią', async () => {
  const app = await createApp({ translation: 'voice', live: true, saves: ['pending'] })
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  app.confirmDialog()
  await settle()
  await settle()
  assert.equal(app.calls.at(-1), 'save_settings', 'sekwencja czeka na zapis')
  const mark = app.mark()
  app.choice.distribution = 'server'
  await app.change('distribution')
  await app.click()
  assert.deepEqual(app.commandsSince(mark), [], 'coś weszło między zatrzymanie a start')
  assert.equal(app.dialogOpen(), false, 'drugie pytanie w trakcie zmiany')
  assert.equal(app.toggleDisabled(), true)
  assert.equal(app.focused(), 'tunnel', 'fokus od razu po odpowiedzi, nie po całej zmianie')
  app.focusElsewhere()
  app.resolveSave()
  await changing
  assert.equal(app.focused(), 'inne pole', 'koniec zmiany zabrał fokus z innego pola')
  await assertStopWorks(app)
})

test('tekst okna podaje pauzę zależną od tłumaczenia (silniki lokalne: kilkanaście sekund)', async () => {
  const app = await createApp({ translation: 'machine_local', live: true })
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  assert.equal(
    app.dialogText(),
    'Zmiana trybu zatrzyma transmisję na kilkanaście sekund i uruchomi ją ponownie. Kontynuować?',
  )
  app.cancelDialog()
  await changing
})

// Tryb dystrybucji w oknie (#661): dopóki transmisja nie trwa, o radiu decyduje zapisany
// formularz, a odpytanie stanu niczego nie przestawia. Kontroler w Rust zmienia tryb sesji
// tylko przy starcie i `switch_distribution`, więc jego domyślny „server” nie może
// nadpisywać zapisanego „tunnel”.

test('zatrzymana transmisja: wybór trybu zostaje po odpytaniach, Start startuje w nim', async () => {
  const app = await createApp({ translation: 'voice' })
  app.choice.distribution = 'tunnel'
  await app.change('distribution')
  app.fireTimer()
  await settle()
  app.fireTimer()
  await settle()
  assert.equal(app.choice.distribution, 'tunnel', 'odpytanie przestawiło tryb na serwer')
  const mark = app.mark()
  await app.click()
  const started = app.argsSince(mark).find(({ command }) => command === 'start_broadcast')
  assert.equal(started.args.mode, 'tunnel', 'Start użył innego trybu niż w oknie')
})

test('okno otwarte z zapisanym tunelem przy kontrolerze w trybie serwera: tunel zostaje', async () => {
  const app = await createApp({ translation: 'voice', saved: 'tunnel' })
  await settle()
  assert.equal(app.choice.distribution, 'tunnel', 'zapisany tryb nie trafił do radia')
  assert.equal(app.tunnelHidden(), true, 'adres tunelu pokazany bez transmisji')
  assert.equal(app.tunnelValue(), '', 'stary adres tunelu bez transmisji')
  assert.equal(app.pairingMode(), 'tunnel', 'kod parowania nie idzie za wybranym trybem')
  app.fireTimer()
  await settle()
  assert.equal(app.choice.distribution, 'tunnel', 'odpytanie przestawiło tryb na serwer')
  assert.equal(app.mode(), 'server', 'kontroler nadal w trybie serwera')
})

test('transmisja trwa w tunelu: status ustawia radio i tryb powrotu', async () => {
  const app = await createApp({ translation: 'voice', live: true, mode: 'tunnel', saved: 'server' })
  assert.equal(app.choice.distribution, 'tunnel', 'radio nie pokazuje trybu transmisji')
  const changing = requestLiveSwitch(app, 'server')
  await settle()
  app.cancelDialog()
  await changing
  assert.equal(app.choice.distribution, 'tunnel', 'anulowanie nie wróciło do trybu transmisji')
})

test('zmiana trybu na żywo: nieudany switch_distribution wraca do trybu zapisanego', async () => {
  const failure = 'Nie udało się zmienić trybu.'
  const app = await createApp({ translation: 'voice', live: true, switchError: failure })
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  app.confirmDialog()
  await changing
  assert.equal(app.state(), 'stopped')
  assert.equal(app.choice.distribution, 'server', 'radio pokazuje tryb, który nie jest zapisany')
  assert.equal(app.saved(), 'server', 'ustawienia na dysku bez zmian')
  assert.equal(app.status(), failure)
})

test('transmisja zakończona przy otwartym oknie: nowy wybór zostaje po odpytaniu', async () => {
  const app = await createApp({ translation: 'voice', live: true })
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  app.endBroadcast()
  app.confirmDialog()
  await changing
  assert.equal(app.choice.distribution, 'tunnel')
  assert.equal(app.saved(), 'tunnel')
  app.fireTimer()
  await settle()
  assert.equal(app.choice.distribution, 'tunnel', 'odpytanie wróciło do starego trybu')
})

test('stan błędu: wybór trybu zostaje po odpytaniu, „Spróbuj ponownie” startuje w nim', async () => {
  const app = await createApp({ translation: 'voice', state: 'error' })
  app.choice.distribution = 'tunnel'
  await app.change('distribution')
  app.fireTimer()
  await settle()
  assert.equal(app.choice.distribution, 'tunnel', 'odpytanie przestawiło tryb')
  const mark = app.mark()
  await app.click()
  const started = app.argsSince(mark).find(({ command }) => command === 'start_broadcast')
  assert.equal(started.args.mode, 'tunnel', '„Spróbuj ponownie” użył innego trybu')
})

test('main.js nie używa window.confirm, alert ani prompt', () => {
  assert.doesNotMatch(MAIN_JS, /\bwindow\.(?:confirm|alert|prompt)\b|(?<![\w.])(?:confirm|alert|prompt)\s*\(/)
})

test('okno potwierdzenia zmiany trybu jest w index.html jak okno aktualizacji', () => {
  const html = uiFile('index.html')
  // Atrybuty mogą być łamane przez Prettier, więc sprawdzamy je niezależnie od kolejności linii.
  const dialog = /<dialog\b[^>]*\bid="distribution-dialog"[^>]*>[\s\S]*?<\/dialog>/.exec(html)?.[0] ?? ''
  assert.match(dialog, /\bclass="pairing-dialog"/)
  assert.match(dialog, /\baria-labelledby="distribution-dialog-title"/)
  assert.match(dialog, /<h2 id="distribution-dialog-title">Zmienić tryb w trakcie transmisji\?<\/h2>/)
  assert.match(dialog, /<p id="distribution-dialog-text"/)
  assert.match(dialog, /<button id="distribution-dialog-confirm" type="button">Zmień tryb<\/button>/)
  assert.match(
    dialog,
    /<button id="distribution-dialog-cancel" type="button" class="secondary">Anuluj<\/button>/,
  )
  assert.doesNotMatch(dialog, /class="hint"/, 'tekst okna poniżej 16 px')
})

// Wolny start (#661): `start_broadcast` w Rust wraca dopiero po całym starcie, więc okno
// pokazuje „Łączenie…” z odpytania, a ten sam przycisk („Anuluj”) przerywa start.
// Późna odpowiedź starego startu nie może udawać błędu ani nadpisać nowszego stanu.

test('wolny start: odpytanie pokazuje „Łączenie…” i „Anuluj”, Anuluj przerywa start bez błędu', async () => {
  const app = await createApp({ translation: 'voice', startPending: true })
  const starting = app.click()
  await settle()
  assert.equal(app.timerCount(), 1, 'brak krótkiego odpytania w trakcie startu')
  app.fireTimer()
  await settle()
  assert.equal(app.state(), 'connecting')
  assert.equal(app.buttonText(), 'Anuluj')
  assert.equal(app.toggleDisabled(), false, '„Anuluj” zablokowany')
  await app.click()
  assert.ok(app.calls.includes('stop_broadcast'), '„Anuluj” nie zatrzymał startu')
  assert.equal(app.state(), 'stopped')
  assert.equal(app.toggleDisabled(), false)
  app.rejectStart('Start transmisji został przerwany.')
  await starting
  assert.equal(app.status(), '', 'błąd przerwanego startu pokazany jak błąd startu')
  assert.equal(app.state(), 'stopped')
  assert.equal(app.toggleDisabled(), false)
})

test('późna odpowiedź startu po Anuluj nie nadpisuje „Zatrzymane”', async () => {
  const app = await createApp({ translation: 'voice', startPending: true })
  const starting = app.click()
  await settle()
  app.fireTimer()
  await settle()
  assert.equal(app.buttonText(), 'Anuluj', 'brak „Anuluj” w trakcie startu')
  await app.click()
  assert.equal(app.state(), 'stopped')
  app.resolveStart({ state: 'live', mode: 'server' })
  await starting
  assert.equal(app.state(), 'stopped', 'późna odpowiedź startu wróciła „Na żywo”')
  assert.equal(app.toggleDisabled(), false)
})

test('drugi start zaraz po Anuluj działa, a późna odpowiedź pierwszego nic nie psuje', async () => {
  const app = await createApp({ translation: 'voice', startPending: true })
  const first = app.click()
  await settle()
  app.fireTimer()
  await settle()
  assert.equal(app.buttonText(), 'Anuluj', 'brak „Anuluj” w trakcie startu')
  await app.click()
  const second = app.click()
  await settle()
  app.rejectStart('Start transmisji został przerwany.')
  await first
  assert.equal(app.status(), '', 'błąd starego startu pokazany')
  assert.equal(app.state(), 'stopped', 'stary start przestawił stan')
  app.fireTimer()
  await settle()
  assert.equal(app.state(), 'connecting')
  app.resolveStart({ state: 'live', mode: 'server' })
  await second
  assert.equal(app.state(), 'live')
  assert.equal(app.toggleDisabled(), false)
})

test('późna odpowiedź odpytania sprzed kliknięcia Start nie nadpisuje stanu', async () => {
  const app = await createApp({ translation: 'voice' })
  app.queueStatus('pending')
  app.fireTimer()
  await settle()
  const starting = app.click()
  await settle()
  app.resolveStatus({ state: 'error', error: 'Stary błąd.', mode: 'server' })
  await settle()
  assert.equal(app.state(), 'live', 'stara odpowiedź ustawiła stan')
  assert.equal(app.status(), '', 'stara odpowiedź pokazała błąd')
  await starting
  assert.equal(app.state(), 'live')
})

test('zmiana trybu w trakcie wolnego startu: przycisk zostaje zablokowany, stan pokazuje „Łączenie…”', async () => {
  const app = await createApp({ translation: 'voice', live: true, startPending: true })
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  app.confirmDialog()
  await settle()
  assert.equal(app.toggleDisabled(), true, 'przycisk włączony przed startem nowej transmisji')
  app.fireTimer()
  await settle()
  assert.equal(app.state(), 'connecting')
  assert.equal(app.buttonText(), 'Anuluj')
  assert.equal(app.toggleDisabled(), true, 'przycisk włączony w trakcie zmiany trybu')
  app.resolveStart({ state: 'live', mode: 'tunnel' })
  await changing
  assert.equal(app.state(), 'live')
  assert.equal(app.toggleDisabled(), false)
})

test('odpytanie przy otwartym oknie zmiany trybu: potwierdzenie zapisuje i startuje nowy tryb', async () => {
  const app = await createApp({ translation: 'voice', live: true })
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  assert.equal(app.dialogOpen(), true)
  app.fireTimer()
  await settle()
  assert.equal(app.choice.distribution, 'server', 'odpytanie w oknie przestawiło radio')
  app.confirmDialog()
  await changing
  const last = (command) => app.invocations.filter((call) => call.command === command).at(-1)
  assert.equal(last('validate_settings').args.settings.distribution, 'tunnel')
  assert.equal(last('check_start').args.mode, 'tunnel')
  assert.equal(last('switch_distribution').args.mode, 'tunnel')
  assert.equal(last('save_settings').args.settings.distribution, 'tunnel')
  assert.equal(last('start_broadcast').args.mode, 'tunnel')
  assert.equal(app.saved(), 'tunnel', 'na dysku został stary tryb')
})

test('Anuluj po odpytaniu w oknie zostawia tryb aktywnej transmisji', async () => {
  const app = await createApp({ translation: 'voice', live: true, mode: 'tunnel' })
  assert.equal(app.choice.distribution, 'tunnel')
  const changing = requestLiveSwitch(app, 'server')
  await settle()
  app.fireTimer()
  await settle()
  app.cancelDialog()
  await changing
  assert.equal(app.choice.distribution, 'tunnel', 'anulowanie nie wróciło do trybu transmisji')
  assert.equal(app.saved(), 'server', 'anulowanie coś zapisało')
})
