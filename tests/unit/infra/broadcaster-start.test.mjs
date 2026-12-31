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
  audioChoice,
  audioStartRefusal,
  channelChoice,
  describeAudioSource,
  describeBroadcastState,
  installUpdateState,
  isBroadcastActive,
} from '../../../apps/broadcaster-desktop/ui/broadcast-status.js'
import {
  CHECK_POLL_MS,
  describeComputerCheck,
  shouldAutoCheck,
  startNote,
} from '../../../apps/broadcaster-desktop/ui/computer-check.js'
import { describeResources } from '../../../apps/broadcaster-desktop/ui/resources.js'
import { countSteps, describeStep } from '../../../apps/broadcaster-desktop/ui/session-steps.js'

const uiFile = (name) =>
  readFileSync(
    fileURLToPath(new URL(`../../../apps/broadcaster-desktop/ui/${name}`, import.meta.url)),
    'utf8',
  )

const ONLINE_STAGES_JS = uiFile('online-stages.js')
// vm nie zna modułów ES: lokalne importy main.js są wycinane, a ich eksporty
// trafiają do kontekstu (online-stages.js jako skrypt, broadcast-status.js wprost).
const MAIN_JS = uiFile('main.js')
  .replace(/^import[\s\S]*?from '\.\/broadcast-status\.js'\r?\n/, '')
  .replace(/^import .* from '\.\/computer-check\.js'\r?\n/m, '')
  .replace(/^import[\s\S]*?from '\.\/online-stages\.js'\r?\n/, '')
  .replace(/^import .* from '\.\/player\.js'\r?\n/m, '')
  .replace(/^import .* from '\.\/resources\.js'\r?\n/m, '')
  .replace(/^import .* from '\.\/session-steps\.js'\r?\n/m, '')

const ONLINE_STAGES_SCRIPT = `${ONLINE_STAGES_JS.replace(/^export /gm, '')}
Object.assign(globalThis, {
  LANGUAGES, GEMINI_VOICES, STT_PROVIDERS, MT_PROVIDERS, TTS_PROVIDERS,
  effectiveStages, showsCustomStages, needsWorkersAccount, visibleKeyFields,
  visibleVoiceFields, voiceHint, needsReorder, settingsFromForm, formFromSettings,
})
`

/** Odczyty okna (pola i podglądy), które nie zmieniają transmisji ani ustawień. */
const READ_ONLY = ['get_pairing', 'get_preview']

/** Nazwa dziennika sesji nadana przez okno. */
const SESSION = '2026-01-01_10-00-00'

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

/**
 * Lista `<select>` jak w przeglądarce: opcje w kolejności dopisywania (grupy po rodzaju),
 * po zmianie listy bez jawnego wyboru zaznacza się pierwsza włączona opcja, a `value`
 * przyjmuje każdą istniejącą wartość (także wyłączonej opcji); nieznana czyści wybór.
 */
function fakeSelect() {
  const select = fakeElement({ options: [], selectedIndex: -1 })
  const autoSelect = () => {
    if (select.selectedIndex !== -1) return
    select.selectedIndex = select.options.findIndex((option) => option.disabled !== true)
  }
  Object.defineProperty(select, 'value', {
    get() {
      return select.options[select.selectedIndex]?.value ?? ''
    },
    set(next) {
      const value = String(next ?? '')
      select.selectedIndex = select.options.findIndex((option) => option.value === value)
    },
  })
  select.replaceChildren = () => {
    select.options = []
    select.selectedIndex = -1
  }
  select.append = (child) => {
    if (child.tagName === 'OPTGROUP') select.options.push(...child.children)
    else select.options.push(child)
    autoSelect()
  }
  return select
}

/** Opcja jak w przeglądarce: bez ustawionej wartości ma wartość swojego tekstu. */
function fakeOption() {
  const option = fakeElement({ tagName: 'OPTION' })
  let value = null
  Object.defineProperty(option, 'value', {
    get() {
      return value ?? option.textContent
    },
    set(next) {
      value = next
    },
  })
  return option
}

/** Element zastępczy: przyjmuje dowolne pola i pamięta procedury obsługi zdarzeń. */
function fakeElement(overrides = {}) {
  const element = {
    dataset: {},
    style: {},
    value: '',
    textContent: '',
    handlers: {},
    attributes: {},
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener: (name, handler) => (element.handlers[name] = handler),
    setAttribute: (name, value) => (element.attributes[name] = String(value)),
    removeAttribute: (name) => delete element.attributes[name],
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
 * `startResult`: błąd transmisji, który `start_broadcast` zwraca jako stan;
 * `mode`: początkowy tryb kontrolera (domyślnie `server`, jak `Session::new` w Rust);
 * `saved`: tryb zapisany na dysku, który wczytuje `load_settings`;
 * `computerCheck`: odpowiedź `get_computer_check`; `models`: lista z `list_local_models`.
 */
async function createApp({
  translation = 'voice',
  live = false,
  state = null,
  mode = 'server',
  saved = 'server',
  savedDevice = null,
  savedSource = 'microphone',
  savedChannel = null,
  audioDevices = [],
  deviceReads = [],
  audioTestReplies = [],
  audioBytesReplies = [],
  switches = [],
  onlinePreset,
  update = null,
  enginesError = null,
  enginesPending = false,
  saves = [],
  statusError = null,
  startError = null,
  startResult = null,
  startPending = false,
  validateError = null,
  checkError = null,
  switchError = null,
  playerError = null,
  computerCheck = null,
  models = null,
} = {}) {
  const choice = {
    translation,
    distribution: 'server',
    audio_source: savedSource,
    ...(onlinePreset ? { online_preset: onlinePreset } : {}),
  }
  let audioTestReplyIndex = 0
  const pendingAudioBytes = []
  const createdUrls = []
  const revokedUrls = []
  const audioInstances = []
  let nextUrlId = 1
  let controllerMode = mode
  // Ustawienia na dysku: zmienia je tylko udany zapis.
  let savedDistribution = saved
  let savedDeviceId = savedDevice
  let savedSourceValue = savedSource
  let savedChannelValue = savedChannel
  let controllerState = state ?? (live ? 'live' : 'stopped')
  let ready = false
  let focused = null
  let activeElement = null
  const radios = {}
  const elements = new Map()
  elements.set('#distribution-dialog', fakeDialog())
  elements.set('#update-dialog', fakeDialog())
  const get = (selector) => {
    if (!elements.has(selector)) elements.set(selector, fakeElement())
    const element = elements.get(selector)
    // Fokus jak w przeglądarce: element go dostaje i jest `document.activeElement`.
    element.focus ??= () => {
      activeElement = element
    }
    return element
  }
  elements.set('#audio-device', fakeSelect())
  elements.set('#input-channel', fakeSelect())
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
  const playerCalls = []
  const pendingLinks = []
  const pendingSaves = []
  const pendingEngines = []
  const pendingStarts = []
  const pendingSwitches = []
  const pendingDeviceReads = []
  const statusAnswers = []
  const pendingStatuses = []
  let saveIndex = 0
  let switchIndex = 0
  let deviceReadIndex = 0
  const invoke = async (command, args) => {
    invocations.push({ command, args })
    switch (command) {
      case 'load_settings':
        return {
          audio_source: savedSourceValue,
          translation: choice.translation,
          distribution: savedDistribution,
          selected_device_id: savedDeviceId,
          input_channel: savedChannelValue,
        }
      case 'save_settings': {
        const keepSaved = () => {
          savedDistribution = args.settings.distribution
          savedDeviceId = args.settings.selected_device_id
          savedSourceValue = args.settings.audio_source
          savedChannelValue = args.settings.input_channel
        }
        const result = saves[saveIndex++] ?? 'ok'
        if (result === 'error') throw 'Formularz ma błąd'
        if (result === 'pending') {
          return new Promise((resolve, reject) =>
            pendingSaves.push({
              resolve: () => {
                keepSaved()
                resolve()
              },
              reject,
            }),
          )
        }
        keepSaved()
        return null
      }
      case 'fetch_link':
        return new Promise((resolve) => pendingLinks.push(resolve))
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
        if (startResult) return { state: 'error', error: startResult, mode: 'server' }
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
      case 'list_audio_devices': {
        // Kolejka odpowiedzi: test steruje tym, czy lista zmieniła się w czasie odczytu.
        const answer = deviceReads[deviceReadIndex++]
        if (answer === 'error') throw 'Nie udało się odczytać urządzeń'
        if (answer === 'pending') {
          return new Promise((resolve) =>
            pendingDeviceReads.push(() => resolve(audioDevices.map((device) => ({ ...device })))),
          )
        }
        return audioDevices.map((device) => ({ ...device }))
      }
      case 'start_audio_test':
        return (
          audioTestReplies[audioTestReplyIndex++] ?? {
            active: true,
            phase: 'silence',
            device_id: args.deviceId,
            elapsed_s: 0,
            duration_s: 10,
            rms_dbfs: null,
            level_ratio: 0,
            complete: false,
            error: null,
          }
        )
      case 'get_audio_test_status':
        return (
          audioTestReplies[audioTestReplyIndex++] ?? {
            active: false,
            phase: 'done',
            device_id: null,
            elapsed_s: 10,
            duration_s: 10,
            rms_dbfs: null,
            level_ratio: 0,
            complete: true,
            error: null,
          }
        )
      case 'get_audio_test_audio': {
        const next = audioBytesReplies.shift()
        if (next === 'pending') {
          return new Promise((resolve) => pendingAudioBytes.push(() => resolve([82, 73, 70, 70])))
        }
        return next ?? [82, 73, 70, 70]
      }
      case 'switch_audio_device': {
        const result = switches[switchIndex++] ?? 'ok'
        if (result === 'error') throw 'Zatrzymaj transmisję, aby zmienić urządzenie wejściowe.'
        const accept = () => {
          // Jak w Rust: zmiana urządzenia zapisuje urządzenie i zeruje kanał, źródło zostaje z dysku.
          savedDeviceId = args.deviceId
          savedChannelValue = null
          return {
            audio_source: savedSourceValue,
            translation: choice.translation,
            distribution: savedDistribution,
            selected_device_id: savedDeviceId,
            input_channel: savedChannelValue,
            online: {},
            app_url: null,
            server_url: null,
          }
        }
        if (result === 'pending') {
          return new Promise((resolve, reject) =>
            pendingSwitches.push({
              deviceId: args.deviceId,
              resolve: () => resolve(accept()),
              reject,
            }),
          )
        }
        return accept()
      }
      case 'check_for_update':
        if (!update) throw 'komenda poza zakresem testu'
        return update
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
      case 'stop_local_engines':
      case 'download_local_models':
      case 'start_computer_check':
        return null
      case 'get_computer_check':
        if (!computerCheck) throw 'komenda poza zakresem testu'
        return computerCheck
      case 'list_local_models':
        if (!models) throw 'komenda poza zakresem testu'
        return { models, downloading: false, total_expected_bytes: 0, total_disk_bytes: 0 }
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
    // Elementy tworzone przez main.js pamiętają dzieci: lista urządzeń jest grupowana.
    createElement: (tag) =>
      tag.toUpperCase() === 'OPTION'
        ? fakeOption()
        : fakeElement({
            tagName: tag.toUpperCase(),
            children: [],
            append(child) {
              this.children.push(child)
            },
          }),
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
  const intervals = new Map()
  const context = vm.createContext({
    window,
    document,
    navigator: {},
    console,
    BROADCAST_BUSY_POLL_MS,
    BROADCAST_POLL_MS,
    describeBroadcastState,
    installUpdateState,
    isBroadcastActive,
    audioChoice,
    audioStartRefusal,
    channelChoice,
    describeAudioSource,
    CHECK_POLL_MS,
    describeComputerCheck,
    shouldAutoCheck,
    startNote,
    countSteps,
    describeResources,
    describeStep,
    sessionName: () => SESSION,
    Blob,
    URL: {
      createObjectURL: () => {
        const url = `blob:test-${nextUrlId++}`
        createdUrls.push(url)
        return url
      },
      revokeObjectURL: (url) => revokedUrls.push(url),
    },
    Audio: class {
      constructor(url) {
        this.url = url
        this.handlers = {}
        this.played = 0
        this.paused = 0
        audioInstances.push(this)
      }
      addEventListener(name, handler) {
        this.handlers[name] = handler
      }
      play() {
        this.played += 1
        return Promise.resolve()
      }
      pause() {
        this.paused += 1
      }
    },
    // Odtwarzacz w przeglądarce sprawdza próba okna; tu liczy się, kiedy main.js go używa.
    createPlayer: ({ onReady }) => ({
      hasMedia: () => true,
      connect: async () => {
        playerCalls.push('connect')
        if (playerError) throw playerError
      },
      play: async () => playerCalls.push('play'),
      pause: () => playerCalls.push('pause'),
      load: () => {
        playerCalls.push('load')
        onReady()
      },
    }),
    setInterval(fn) {
      const id = nextTimerId++
      intervals.set(id, fn)
      return id
    },
    setTimeout(fn, delay) {
      const id = nextTimerId++
      timers.set(id, { fn, delay })
      return id
    },
    clearInterval(id) {
      intervals.delete(id)
    },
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

  /** Treść powiadomienia o błędzie; `null`, gdy go nie widać. */
  const toast = () => (get('#error-toast').hidden === false ? get('#error-toast-text').textContent : null)

  return {
    choice,
    /** Polecenia dla odtwarzacza od ostatniego odczytu. */
    playerCalls: () => playerCalls.splice(0),
    playerStatus: () => get('#player-status').textContent,
    clickLoadLink: () => get('#load-link').handlers.click(),
    resolveLink: () => pendingLinks.shift()(new ArrayBuffer(8)),
    pickFile: (name) => {
      get('#player-file').files = [{ name }]
      get('#player-file').handlers.change()
    },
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
    /** Komunikat okna: błąd z powiadomienia na górze albo tekst na dole. */
    status: () => toast() ?? get('#status').textContent,
    toast,
    closeToast: () => get('#error-toast-close').handlers.click(),
    press: (selector) => get(selector).handlers.click(),
    state: () => get('#broadcast-state').dataset.state,
    change: (name) => get('#settings').handlers.change({ target: { name, value: choice[name] } }),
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
    dialogTitle: () => get('#distribution-dialog-title').textContent,
    latency: () => get('#preview-latency').textContent,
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
    integratedGpuDisabled: () => get('#integrated-gpu').disabled === true,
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
    /** Wybór urządzenia wejściowego w oknie; zwraca obietnicę obsługi zmiany. */
    selectAudioDevice: (id) => {
      get('#audio-device').value = id
      return get('#audio-device').handlers.change()
    },
    audioDeviceValue: () => get('#audio-device').value,
    /** Wybór kanału w oknie, jak zdarzenie `change` listy; '' = automatycznie. */
    selectChannel: (value) => {
      get('#input-channel').value = value
      return get('#settings').handlers.change({ target: { name: 'input_channel', value } })
    },
    channelView: () => ({
      hidden: get('#input-channel-field').hidden === true,
      value: get('#input-channel').value,
      options: get('#input-channel').options.map((option) => option.value),
    }),
    /** Zdanie „Dźwięk z: …” nad przyciskiem startu. */
    audioSummary: () => get('#audio-source-summary').textContent,
    /** Identyfikatory opcji listy w kolejności pokazania. */
    audioOptions: () => get('#audio-device').options.map((option) => option.value),
    /** Opcja listy numer `index` (od zera): wartość, tekst i wyłączenie. */
    audioOptionAt: (index) => {
      const option = get('#audio-device').options[index]
      return option && { value: option.value, text: option.textContent, disabled: option.disabled === true }
    },
    /** Klik „Odśwież listę urządzeń”; zwraca obietnicę odczytu. */
    refreshClick: () => clickButton(get('#refresh-audio-devices'), '„Odśwież listę urządzeń”'),
    /** aria-disabled przycisku odświeżania (null = brak atrybutu). */
    refreshAriaDisabled: () => get('#refresh-audio-devices').attributes['aria-disabled'] ?? null,
    /** Czy fokus wrócił na przycisk odświeżania. */
    refreshFocused: () => activeElement === get('#refresh-audio-devices'),
    audioStatus: () => get('#audio-devices-status').textContent,
    /** Rozstrzyga pierwszy czekający odczyt listy: bieżąca lista urządzeń. */
    resolveDeviceRead: () => pendingDeviceReads.shift()?.(),
    /** Klik „Test mikrofonu”: odmowa albo wysłanie wybranego urządzenia. */
    audioTestClick: () => clickButton(get('#start-audio-test'), '„Test mikrofonu”'),
    audioTestStatus: () => get('#audio-test-status').textContent,
    /** Urządzenie w ostatnim wywołaniu `start_audio_test` (null = domyślne). */
    audioTestDevice: () =>
      invocations.filter(({ command }) => command === 'start_audio_test').at(-1)?.args?.deviceId ?? null,
    audioTestMode: () =>
      invocations.filter(({ command }) => command === 'start_audio_test').at(-1)?.args?.mode ?? null,
    audioTestView: () => ({
      step: get('#audio-test-step').textContent,
      stepHidden: get('#audio-test-step').hidden === true,
      timelineHidden: get('#audio-test-timeline').hidden === true,
      resultHidden: get('#audio-test-result').hidden === true,
      title: get('#audio-test-verdict-title').textContent,
      advice: get('#audio-test-verdict-advice').textContent,
      note: get('#audio-test-verdict-note').textContent,
      noteHidden: get('#audio-test-verdict-note').hidden === true,
      rawDisabled: get('#play-audio-raw').disabled === true,
      filteredHidden: get('#play-audio-filtered').hidden === true,
      filteredDisabled: get('#play-audio-filtered').disabled === true,
    }),
    runAudioTestPoll: async () => {
      for (const callback of [...intervals.values()]) {
        await callback()
      }
    },
    playRawClick: () => clickButton(get('#play-audio-raw'), '„Przed filtrem”'),
    resolveAudioBytes: () => pendingAudioBytes.shift()?.(),
    playbackState: () => ({
      createdUrls: [...createdUrls],
      revokedUrls: [...revokedUrls],
      audioInstances,
    }),
    /** Źródło dźwięku pokazane radiem. */
    audioSource: () => choice.audio_source,
    /** Urządzenie i źródło zapisane na dysku. */
    savedAudio: () => ({ device: savedDeviceId, source: savedSourceValue }),
    savedChannel: () => savedChannelValue,
    /**
     * Rozstrzyga pierwszą czekającą zmianę urządzenia: przyjęta (`ok`) albo odmowa (`error`).
     * Zwraca urządzenie, którego dotyczyła, albo null.
     */
    resolveSwitch: (result = 'ok') => {
      const entry = pendingSwitches.shift()
      if (!entry) return null
      if (result === 'error') entry.reject('Zatrzymaj transmisję, aby zmienić urządzenie wejściowe.')
      else entry.resolve()
      return entry.deviceId
    },
    installDisabled: () => get('#install-update').disabled === true,
    installTitle: () => get('#install-update').title ?? '',
    installDialogDisabled: () => get('#update-dialog-install').disabled === true,
    installDialogText: () => get('#update-dialog-text').textContent,
    /** Fokus w oknie instalacji: „install”, „cancel” albo null. */
    dialogFocus: () =>
      activeElement === get('#update-dialog-install')
        ? 'install'
        : activeElement === get('#update-dialog-cancel')
          ? 'cancel'
          : null,
    focusInstall: () => get('#update-dialog-install').focus(),
    openInstall: () => clickButton(get('#install-update'), '„Zainstaluj”'),
    installDialogOpen: () => get('#update-dialog').open === true,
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

test('przełącznik grafiki zintegrowanej jest zablokowany tylko w trakcie transmisji', async () => {
  const live = await createApp({ translation: 'machine_local', live: true })
  assert.equal(live.integratedGpuDisabled(), true)
  const stopped = await createApp({ translation: 'machine_local' })
  assert.equal(stopped.integratedGpuDisabled(), false)
})

/** Odpowiedź `get_computer_check` po skończonej próbie. */
const finishedCheck = (result) => ({
  progress: { running: false, phase: 'speech', elapsed_s: 0, total_s: 0, error: null },
  result,
})

test('tryb lokalny: start pokazuje wynik próby komputera', async () => {
  const app = await createApp({
    translation: 'machine_local',
    computerCheck: finishedCheck({
      title: 'Nie nadąża',
      advice: 'Użyj trybu online.',
      checked_at: '2026-01-02_03-04-05',
      stale: false,
      max_latency_ms: 19_000,
      lost: 0,
    }),
  })
  await app.click()
  assert.match(app.status(), /Nie nadąża\. Użyj trybu online\./)
  assert.equal(app.state(), 'live', 'wynik próby nie blokuje startu')
})

test('po pobraniu modeli próba komputera rusza sama, z czasem z okna', async () => {
  const app = await createApp({
    translation: 'machine_local',
    computerCheck: finishedCheck(null),
    models: [{ file: 'model.gguf', disk_bytes: 1, expected_bytes: 1, downloaded: true }],
  })
  assert.ok(!app.calls.includes('start_computer_check'), 'samo otwarcie okna nie zaczyna próby')
  await app.press('#download-models')
  const started = app.invocations.filter(({ command }) => command === 'start_computer_check')
  assert.deepEqual(plain(started.map(({ args }) => args)), [{ startedAt: SESSION }])
})

test('niepełne pobieranie i trwająca transmisja nie zaczynają próby komputera', async () => {
  const model = { file: 'model.gguf', disk_bytes: 1, expected_bytes: 2 }
  for (const options of [
    { models: [{ ...model, downloaded: false }] },
    { models: [{ ...model, downloaded: true }], live: true },
  ]) {
    const app = await createApp({
      translation: 'machine_local',
      computerCheck: finishedCheck(null),
      ...options,
    })
    await app.press('#download-models')
    assert.ok(!app.calls.includes('start_computer_check'))
  }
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
  assert.deepEqual(plain(started.args), {
    mode: 'tunnel',
    cloudflaredBin: null,
    startedAt: SESSION,
  })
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
    'stop_local_engines',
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
  assert.deepEqual(app.commandsSince(mark), ['get_status', 'save_settings', 'stop_local_engines'])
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
  assert.deepEqual(app.commandsSince(mark), ['get_status', 'save_settings', 'stop_local_engines'])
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

test('koniec transmisji w trybie innym niż lokalny zatrzymuje silniki lokalne', async () => {
  const app = await createApp({ translation: 'voice', live: true })
  const mark = app.mark()
  app.endBroadcast()
  app.fireTimer()
  await settle()
  assert.ok(app.commandsSince(mark).includes('stop_local_engines'), 'silniki lokalne nie zatrzymane')
})

test('koniec transmisji w trybie lokalnym nie zatrzymuje silników lokalnych', async () => {
  const app = await createApp({ translation: 'machine_local', live: true })
  const mark = app.mark()
  app.endBroadcast()
  app.fireTimer()
  await settle()
  assert.ok(
    !app.commandsSince(mark).includes('stop_local_engines'),
    'silniki lokalne zatrzymane mimo trybu lokalnego',
  )
})

test('nieudana zmiana trybu na żywo zatrzymuje silniki lokalne', async () => {
  const app = await createApp({
    translation: 'voice',
    live: true,
    switchError: 'Nie udało się zmienić trybu.',
  })
  const mark = app.mark()
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  app.confirmDialog()
  await changing
  assert.ok(
    app.commandsSince(mark).includes('stop_local_engines'),
    'silniki lokalne nie zatrzymane po nieudanej zmianie',
  )
})

test('anulowana zmiana trybu przy trwającej transmisji nie zatrzymuje silników lokalnych', async () => {
  const app = await createApp({ translation: 'voice', live: true })
  const mark = app.mark()
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  app.cancelDialog()
  await changing
  assert.ok(
    !app.commandsSince(mark).includes('stop_local_engines'),
    'silniki lokalne zatrzymane mimo anulowanej zmiany',
  )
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

test('mowa na mowę: start dopiero po potwierdzeniu kosztu, „Anuluj” niczego nie uruchamia', async () => {
  const app = await createApp({ translation: 'machine_online' })
  app.choice.online_preset = 'speech_to_speech'
  const refused = app.click()
  await settle()
  assert.equal(app.dialogOpen(), true, 'start bez pokazania kosztu')
  assert.equal(app.dialogTitle(), 'Uruchomić płatne tłumaczenie?')
  assert.match(app.dialogText(), /2,2 USD za godzinę/)
  assert.deepEqual(app.startCalls(), [], 'start przed odpowiedzią')
  app.cancelDialog()
  await refused
  assert.deepEqual(app.startCalls(), [], 'start mimo odmowy')
  assert.equal(app.toggleDisabled(), false, 'przycisk startu zostaje zablokowany')

  const accepted = app.click()
  await settle()
  app.confirmDialog()
  await accepted
  assert.deepEqual(app.startCalls(), ['start_broadcast'])
  assert.equal(app.state(), 'live')

  const stopping = app.click()
  await settle()
  assert.equal(app.dialogOpen(), false, 'zatrzymanie nie pyta o koszt')
  await stopping
  assert.equal(app.state(), 'stopped')
})

test('mowa na mowę: bez okna potwierdzenia transmisja nie startuje', async () => {
  const app = await createApp({ translation: 'machine_online' })
  app.choice.online_preset = 'speech_to_speech'
  app.breakDialog()
  await app.click()
  assert.deepEqual(app.startCalls(), [])
  assert.match(app.status(), /Nie udało się otworzyć okna potwierdzenia/)
})

test('mowa na mowę: zmiana trybu na żywo podaje koszt w tym samym oknie', async () => {
  const app = await createApp({ translation: 'machine_online', live: true })
  app.choice.online_preset = 'speech_to_speech'
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  assert.equal(app.dialogTitle(), 'Zmienić tryb w trakcie transmisji?')
  assert.match(app.dialogText(), /2,2 USD za godzinę/)
  app.confirmDialog()
  await changing
  assert.equal(app.dialogOpen(), false, 'drugie pytanie po zatrzymaniu zostawiłoby ciszę')
  assert.equal(app.state(), 'live')
})

test('koszt mowy na mowę dotyczy tylko trybu online: żywy głos startuje bez pytania', async () => {
  const app = await createApp({ translation: 'voice' })
  app.choice.online_preset = 'speech_to_speech'
  await app.click()
  assert.equal(app.dialogOpen(), false)
  assert.equal(app.state(), 'live')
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
    /<button id="distribution-dialog-cancel" type="button" class="secondary" autofocus>Anuluj<\/button>/,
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

// Urządzenie wejściowe (#760): program odmawia zmiany w trakcie transmisji. Po odmowie okno
// musi pokazywać to, co jest na dysku (urządzenie i źródło), a nie wybór, który nie został przyjęty.

const DEVICES = [
  { id: 'mic-1', name: 'Mikrofon', is_default: true },
  { id: 'usb-1', name: 'Karta USB', is_default: false },
  { id: 'jack-1', name: 'Wejście jack', is_default: false },
]

test('odmowa zmiany urządzenia w transmisji: wracają urządzenie i źródło z dysku, błąd programu widoczny', async () => {
  const app = await createApp({
    live: true,
    audioDevices: DEVICES,
    savedDevice: 'mic-1',
    savedSource: 'microphone',
    switches: ['error'],
  })
  await app.selectAudioDevice('usb-1')
  assert.equal(app.audioSource(), 'microphone', 'radio zostało przy źródle odrzuconego urządzenia')
  assert.equal(app.audioDeviceValue(), 'mic-1', 'lista pokazuje urządzenie, którego nie ma na dysku')
  assert.equal(app.status(), 'Zatrzymaj transmisję, aby zmienić urządzenie wejściowe.')
})

test('odmowa bez zapisanego urządzenia: lista wraca na domyślny wybór, źródło z dysku', async () => {
  const app = await createApp({
    live: true,
    audioDevices: DEVICES,
    savedSource: 'microphone',
    switches: ['error'],
  })
  await app.selectAudioDevice('usb-1')
  assert.equal(app.audioDeviceValue(), 'mic-1', 'lista nie pokazała domyślnego wejścia')
  assert.equal(app.audioSource(), 'microphone', 'radio nie wróciło do zapisanego źródła')
})

// Jedna lista wszystkich wejść (#962), w kolejności systemu; rodzaj z nazwy nic nie ukrywa.
const DEVICES_SYSTEM_ORDER = [
  { id: 'jack-1', name: 'Wejście jack', is_default: false },
  { id: 'mic-1', name: 'Mikrofon', is_default: false },
  { id: 'usb-1', name: 'Karta USB', is_default: false },
  { id: 'usb-2', name: 'Druga karta USB', is_default: true },
]

test('lista pokazuje wszystkie urządzenia w kolejności systemu', async () => {
  const app = await createApp({ audioDevices: DEVICES_SYSTEM_ORDER })
  assert.deepEqual(app.audioOptions(), ['jack-1', 'mic-1', 'usb-1', 'usb-2'])
})

test('lista pokazuje domyślne wejście systemu, nie pierwszą pozycję listy', async () => {
  const app = await createApp({ audioDevices: DEVICES_SYSTEM_ORDER, savedSource: 'microphone' })
  assert.equal(app.audioDeviceValue(), 'usb-2', 'wybrano pierwsze urządzenie listy, nie domyślne')
})

test('odmowa z zapisanym urządzeniem spoza listy: lista pokazuje „odłączone”, nie martwy identyfikator', async () => {
  const app = await createApp({
    live: true,
    audioDevices: DEVICES_SYSTEM_ORDER,
    savedDevice: 'gone-1',
    savedSource: 'microphone',
    switches: ['error'],
  })
  await app.selectAudioDevice('jack-1')
  assert.equal(app.audioDeviceValue(), '', 'wybrano urządzenie, którego nie ma na dysku')
  assert.deepEqual(app.audioOptionAt(0), {
    value: '',
    text: 'Zapisane urządzenie jest odłączone. Wybierz inne.',
    disabled: true,
  })
  assert.equal(app.audioSource(), 'microphone', 'radio nie wróciło do zapisanego źródła')
})

test('pokazane zastępstwo nie trafia do zapisu: zapis innego pola zostawia puste urządzenie', async () => {
  const app = await createApp({ audioDevices: DEVICES_SYSTEM_ORDER, savedSource: 'microphone' })
  assert.equal(app.audioDeviceValue(), 'usb-2', 'brak pokazanego zastępstwa')
  await app.change('app_url')
  const saved = app.invocations.filter(({ command }) => command === 'save_settings').at(-1)
  assert.equal(saved.args.settings.selected_device_id, null, 'zapis zapisał pokazane zastępstwo')
})

test('zapis innego pola przy odłączonym urządzeniu: zastępstwo zostaje, a zapisane id nie ginie', async () => {
  const app = await createApp({
    audioDevices: DEVICES_SYSTEM_ORDER,
    savedDevice: 'gone-1',
    savedSource: 'microphone',
  })
  assert.equal(app.audioDeviceValue(), '')
  await app.change('app_url')
  const saved = app.invocations.filter(({ command }) => command === 'save_settings').at(-1)
  assert.equal(saved.args.settings.selected_device_id, 'gone-1', 'zapis usunął urządzenie z dysku')
})

test('wybór urządzenia przez użytkownika trafia do zapisu', async () => {
  const app = await createApp({ audioDevices: DEVICES, savedSource: 'microphone' })
  await app.selectAudioDevice('usb-1')
  const saved = app.invocations.filter(({ command }) => command === 'save_settings').at(-1)
  assert.equal(saved.args.settings.selected_device_id, 'usb-1')
})

test('zapis odrzucony po udanej zmianie urządzenia: okno pokazuje to, co jest zapisane', async () => {
  const app = await createApp({
    audioDevices: DEVICES,
    savedDevice: 'mic-1',
    savedSource: 'microphone',
    switches: ['ok'],
    saves: ['error'],
  })
  await app.selectAudioDevice('usb-1')
  assert.equal(app.audioDeviceValue(), 'usb-1', 'program zapisał nowe urządzenie')
  assert.equal(app.audioSource(), 'microphone', 'radio pokazuje źródło, którego nie ma na dysku')
  assert.equal(app.status(), 'Formularz ma błąd')
})

test('druga zmiana urządzenia w trakcie pierwszej: spóźniona odmowa nie miesza okna', async () => {
  const app = await createApp({
    audioDevices: DEVICES,
    savedDevice: 'mic-1',
    savedSource: 'microphone',
    switches: ['pending', 'ok'],
  })
  const first = app.selectAudioDevice('usb-1')
  await settle()
  const second = app.selectAudioDevice('jack-1')
  await settle()
  app.resolveSwitch('error')
  await first
  await second
  assert.equal(app.audioDeviceValue(), 'jack-1', 'spóźniona odmowa cofnęła wybór')
  assert.equal(app.audioSource(), 'microphone', 'radio nie pokazuje ostatniego wyboru')
  assert.deepEqual(app.savedAudio(), { device: 'jack-1', source: 'microphone' })
})

test('odmowa po wcześniejszym udanym zapisie: okno pokazuje ostatni zapis, nie stan sprzed zapisu', async () => {
  const app = await createApp({
    audioDevices: DEVICES,
    savedDevice: 'mic-1',
    savedSource: 'microphone',
    switches: ['ok', 'error'],
  })
  await app.selectAudioDevice('usb-1')
  await app.selectAudioDevice('jack-1')
  assert.equal(app.audioDeviceValue(), 'usb-1', 'lista nie pokazuje ostatniego zapisanego urządzenia')
  assert.equal(app.audioSource(), 'microphone', 'radio nie pokazuje ostatniego zapisanego źródła')
})

test('pierwszy zapis odrzucony po drugim wyborze nie cofa listy', async () => {
  const app = await createApp({
    audioDevices: DEVICES,
    savedDevice: 'mic-1',
    savedSource: 'microphone',
    switches: ['ok', 'pending'],
    saves: ['pending', 'ok'],
  })
  const first = app.selectAudioDevice('usb-1')
  await settle()
  const second = app.selectAudioDevice('jack-1')
  await settle()
  app.rejectSave('Formularz ma błąd')
  await first
  await settle()
  assert.equal(app.audioDeviceValue(), 'jack-1', 'spóźniona odmowa pierwszego zapisu cofnęła drugi wybór')
  app.resolveSwitch('ok')
  await second
})

test('odmowa zapisu po kliknięciu źródła: radio wraca do zapisanego źródła', async () => {
  const app = await createApp({
    live: true,
    audioDevices: DEVICES,
    savedSource: 'microphone',
    saves: ['error'],
  })
  app.choice.audio_source = 'file'
  await app.change('audio_source')
  assert.equal(app.audioSource(), 'microphone', 'radio zostało na odrzuconym źródle')
  assert.equal(app.audioDeviceValue(), 'mic-1', 'lista nie wróciła do zapisanego urządzenia')
})

test('dwie zmiany urządzenia biegną jedna po drugiej: druga czeka na pierwszą', async () => {
  const app = await createApp({
    audioDevices: DEVICES,
    savedDevice: 'mic-1',
    savedSource: 'microphone',
    switches: ['pending', 'ok'],
  })
  const first = app.selectAudioDevice('usb-1')
  await settle()
  const second = app.selectAudioDevice('jack-1')
  await settle()
  const switches = () => app.calls.filter((name) => name === 'switch_audio_device').length
  assert.equal(switches(), 1, 'druga zmiana nie czekała na pierwszą')
  app.resolveSwitch('ok')
  await first
  await second
  assert.equal(switches(), 2)
})

test('pierwsza zmiana przyjęta po drugim wyborze nie zapisuje: kolejność wywołań', async () => {
  const app = await createApp({
    audioDevices: DEVICES,
    savedDevice: 'mic-1',
    savedSource: 'microphone',
    switches: ['pending', 'ok'],
  })
  const first = app.selectAudioDevice('usb-1')
  await settle()
  const second = app.selectAudioDevice('jack-1')
  await settle()
  const mark = app.mark()
  app.resolveSwitch('ok')
  await first
  await second
  assert.deepEqual(app.commandsSince(mark), ['switch_audio_device', 'save_settings'])
})

test('odłączone zapisane urządzenie: pierwsza pozycja to wyłączone zastępstwo, nic innego nie jest wybrane', async () => {
  const app = await createApp({
    audioDevices: DEVICES,
    savedDevice: 'gone-1',
    savedSource: 'microphone',
  })
  assert.equal(app.audioDeviceValue(), '', 'lista pokazała inne urządzenie niż zapisane')
  assert.deepEqual(app.audioOptionAt(0), {
    value: '',
    text: 'Zapisane urządzenie jest odłączone. Wybierz inne.',
    disabled: true,
  })
})

test('wybór prawdziwego urządzenia zdejmuje zastępstwo i zapisuje wybór', async () => {
  const app = await createApp({
    audioDevices: DEVICES,
    savedDevice: 'gone-1',
    savedSource: 'microphone',
  })
  await app.selectAudioDevice('usb-1')
  assert.equal(app.audioDeviceValue(), 'usb-1')
  assert.notEqual(app.audioOptionAt(0)?.value, '', 'zastępstwo zostało na liście')
  assert.deepEqual(app.savedAudio(), { device: 'usb-1', source: 'microphone' })
})

test('urządzenie wróciło do listy: znowu jest wybrane', async () => {
  const app = await createApp({
    audioDevices: DEVICES,
    savedDevice: 'jack-1',
    savedSource: 'microphone',
  })
  assert.equal(app.audioDeviceValue(), 'jack-1', 'lista przeszła na domyślne mikrofonu')
})

test('zmiana źródła na plik i z powrotem zostawia wybrane urządzenie', async () => {
  const app = await createApp({ audioDevices: DEVICES, savedDevice: 'usb-1' })
  for (const source of ['file', 'microphone']) {
    app.choice.audio_source = source
    await app.change('audio_source')
    assert.deepEqual(app.savedAudio(), { device: 'usb-1', source })
  }
  assert.equal(app.audioDeviceValue(), 'usb-1')
})

for (const [name, pick, expected] of [
  ['urządzenie z listy', (app) => app.selectAudioDevice('mic-1'), 'mic-1'],
  [
    'powrót do poprzedniego źródła',
    (app) => {
      app.choice.audio_source = 'microphone'
      return app.change('audio_source')
    },
    'jack-1',
  ],
]) {
  test(`wybór po zmianie źródła w trakcie przełączania wygrywa: ${name}`, async () => {
    const app = await createApp({
      audioDevices: DEVICES,
      savedDevice: 'mic-1',
      savedSource: 'microphone',
      switches: ['pending', 'ok'],
    })
    const switching = app.selectAudioDevice('jack-1')
    await settle()
    const mark = app.mark()
    app.choice.audio_source = 'file'
    const older = app.change('audio_source')
    const newer = pick(app)
    app.resolveSwitch('ok')
    await Promise.all([switching, older, newer])
    const saves = app.argsSince(mark).filter(({ command }) => command === 'save_settings')
    assert.equal(saves.at(-1).args.settings.selected_device_id, expected)
  })
}

test('start w trakcie zmiany źródła czeka na jej zapis', async () => {
  const app = await createApp({
    audioDevices: DEVICES,
    savedDevice: 'mic-1',
    savedSource: 'microphone',
    switches: ['pending'],
  })
  const switching = app.selectAudioDevice('jack-1')
  await settle()
  const mark = app.mark()
  app.choice.audio_source = 'file'
  const change = app.change('audio_source')
  const start = app.click()
  await settle()
  assert.ok(!app.commandsSince(mark).includes('start_broadcast'), 'start wyprzedził zmianę źródła')
  app.resolveSwitch('ok')
  await Promise.all([switching, change, start])
  const calls = app.argsSince(mark)
  const startAt = calls.findIndex(({ command }) => command === 'start_broadcast')
  const saved = calls.slice(0, startAt).findLast(({ command }) => command === 'save_settings')
  assert.ok(startAt > 0, 'transmisja nie ruszyła')
  assert.equal(saved.args.settings.audio_source, 'file')
  assert.equal(saved.args.settings.selected_device_id, 'jack-1')
})

test('zmiana źródła czeka na trwające przełączenie urządzenia, więc jej zapis jest ostatni', async () => {
  const app = await createApp({
    audioDevices: DEVICES,
    savedDevice: 'mic-1',
    savedSource: 'microphone',
    switches: ['pending'],
  })
  const switching = app.selectAudioDevice('jack-1')
  await settle()
  const mark = app.mark()
  app.choice.audio_source = 'file'
  const change = app.change('audio_source')
  await settle()
  assert.deepEqual(app.commandsSince(mark), [], 'zapis wyprzedził trwające przełączenie')
  app.resolveSwitch('ok')
  await switching
  await change
  const saves = app.argsSince(mark).filter(({ command }) => command === 'save_settings')
  assert.equal(saves.length, 1)
  assert.equal(saves[0].args.settings.audio_source, 'file')
  assert.equal(saves[0].args.settings.selected_device_id, 'jack-1')
})

test('test mikrofonu przy odłączonym urządzeniu: odmowa startu, bez wysłania innego urządzenia', async () => {
  const app = await createApp({
    audioDevices: DEVICES,
    savedDevice: 'gone-1',
    savedSource: 'microphone',
  })
  const mark = app.mark()
  await app.audioTestClick()
  assert.deepEqual(app.commandsSince(mark), [], 'test wysłał urządzenie, którego nie ma na liście')
  assert.equal(
    app.audioTestStatus(),
    'Nie znaleziono urządzenia wejściowego: gone-1. Wybierz inne wejście audio.',
  )
})

test('test mikrofonu używa urządzenia pokazanego na liście', async () => {
  const app = await createApp({ audioDevices: DEVICES_SYSTEM_ORDER, savedSource: 'microphone' })
  assert.equal(app.audioDeviceValue(), 'usb-2')
  await app.audioTestClick()
  assert.equal(app.audioTestDevice(), 'usb-2')
})

test('pusta lista urządzeń: test mikrofonu wysyła null (domyślne wejście)', async () => {
  const mic = await createApp({ audioDevices: [], savedSource: 'microphone' })
  assert.equal(mic.audioDeviceValue(), '', 'pusta lista pokazała jakąś wartość')
  const micMark = mic.mark()
  await mic.audioTestClick()
  assert.ok(mic.commandsSince(micMark).includes('start_audio_test'), 'mikrofon nie wystartował testu')
  assert.equal(mic.audioTestDevice(), null, 'test wysłał tekst opcji zamiast domyślnego wejścia')
})

test('system-default bez urządzenia domyślnego: lista bez wyboru, test wysyła null jak start', async () => {
  const app = await createApp({
    audioDevices: [{ id: 'usb-1', name: 'Karta USB', is_default: false }],
    savedSource: 'microphone',
  })
  assert.equal(app.audioDeviceValue(), '', 'lista wybrała urządzenie, którego start nie użyje')
  const mark = app.mark()
  await app.audioTestClick()
  assert.ok(app.commandsSince(mark).includes('start_audio_test'), 'test nie wystartował')
  assert.equal(app.audioTestDevice(), null, 'test wysłał urządzenie, którego start nie użyje')
})

test('odmówiony wybór urządzenia nie trafia do późniejszego zapisu innego pola', async () => {
  const app = await createApp({
    live: true,
    audioDevices: DEVICES,
    savedDevice: 'mic-1',
    savedSource: 'microphone',
    switches: ['error'],
  })
  await app.selectAudioDevice('usb-1')
  assert.equal(app.audioDeviceValue(), 'mic-1', 'lista nie wróciła do zapisanego urządzenia')
  await app.change('app_url')
  const saved = app.invocations.filter(({ command }) => command === 'save_settings').at(-1)
  assert.equal(saved.args.settings.selected_device_id, 'mic-1', 'zapis wziął odmówione urządzenie')
})

test('spóźniony zapis pierwszej zmiany nie przestawia listy na jej urządzenie', async () => {
  const app = await createApp({
    audioDevices: DEVICES,
    savedDevice: 'mic-1',
    savedSource: 'microphone',
    switches: ['ok', 'pending'],
    saves: ['pending'],
  })
  const first = app.selectAudioDevice('usb-1')
  await settle()
  const second = app.selectAudioDevice('jack-1')
  await settle()
  app.resolveSave()
  await settle()
  assert.equal(app.audioDeviceValue(), 'jack-1', 'spóźniony zapis cofnął ostatni wybór')
  app.resolveSwitch('ok')
  await first
  await second
  assert.equal(app.audioDeviceValue(), 'jack-1')
})

// Wejście z miksera (#962): okno mówi, skąd pójdzie dźwięk, i pozwala wybrać kanał.

test('przed startem okno pokazuje nazwę urządzenia, z którego pójdzie dźwięk', async () => {
  const app = await createApp({ audioDevices: DEVICES })
  assert.equal(app.audioSummary(), 'Dźwięk z: Mikrofon (domyślne wejście systemu)')
  await app.selectAudioDevice('usb-1')
  assert.equal(app.audioSummary(), 'Dźwięk z: Karta USB')
  app.choice.audio_source = 'file'
  await app.change('audio_source')
  assert.equal(app.audioSummary(), 'Dźwięk z: plik lub link')
})

test('start bez wyboru czyta listę jeszcze raz: nowe domyślne wejście widać w oknie', async () => {
  const devices = [{ id: 'mic-1', name: 'Mikrofon', is_default: true }]
  const app = await createApp({ audioDevices: devices })
  devices[0].is_default = false
  devices.push({ id: 'mixer', name: 'X18/XR18', is_default: true })
  const mark = app.mark()
  await app.click()
  assert.equal(app.audioSummary(), 'Dźwięk z: X18/XR18 (domyślne wejście systemu)')
  const commands = app.commandsSince(mark)
  assert.ok(commands.indexOf('list_audio_devices') < commands.indexOf('start_broadcast'))
})

test('błąd odczytu listy przy starcie nie blokuje transmisji', async () => {
  const app = await createApp({ audioDevices: DEVICES, deviceReads: ['ok', 'error'] })
  await app.click()
  assert.equal(app.state(), 'live')
  assert.deepEqual(app.audioOptions(), ['mic-1', 'usb-1', 'jack-1'])
})

test('zapisane urządzenie w innym gnieździe USB jest wybrane bez zapisu, z informacją', async () => {
  const app = await createApp({
    audioDevices: [
      { id: 'mic-1', name: 'Mikrofon', is_default: true },
      { id: 'Mikrofon (2- USB Audio Device)', name: 'Mikrofon (2- USB Audio Device)', is_default: false },
    ],
    savedDevice: 'Mikrofon (USB Audio Device)',
  })
  assert.equal(app.audioDeviceValue(), 'Mikrofon (2- USB Audio Device)')
  assert.match(app.audioSummary(), /2- USB Audio Device\) \(zapisane urządzenie w innym gnieździe\)$/)
  assert.ok(!app.calls.includes('save_settings'))
  await app.audioTestClick()
  assert.equal(app.audioTestDevice(), 'Mikrofon (2- USB Audio Device)')
})

test('kilka urządzeń o zapisanej nazwie: okno prosi o wybór i nie zgaduje', async () => {
  const app = await createApp({
    audioDevices: [2, 3].map((port) => {
      const name = `Mikrofon (${port}- USB Audio Device)`
      return { id: name, name, is_default: port === 2 }
    }),
    savedDevice: 'Mikrofon (USB Audio Device)',
  })
  assert.equal(app.audioDeviceValue(), '')
  assert.equal(app.audioOptionAt(0).text, 'Jest kilka takich urządzeń. Wybierz jedno.')
  assert.match(app.audioSummary(), /Wybierz jedno z listy urządzeń/)
})

const MIXER = [
  { id: 'mic-1', name: 'Mikrofon', is_default: true, channels: 1 },
  { id: 'mixer', name: 'X18/XR18', is_default: false, channels: 18 },
]

test('wybór kanału: tylko przy wielu kanałach, zapis od razu, także w trakcie transmisji', async () => {
  const app = await createApp({ live: true, audioDevices: MIXER, savedDevice: 'mixer' })
  assert.equal(app.channelView().hidden, false)
  assert.equal(app.channelView().value, '')
  assert.equal(app.channelView().options.length, 19)
  const mark = app.mark()
  await app.selectChannel('7')
  assert.deepEqual(app.commandsSince(mark), ['save_settings'])
  assert.equal(app.argsSince(mark)[0].args.settings.input_channel, 7)
  assert.equal(app.audioSummary(), 'Dźwięk z: X18/XR18, kanał 7')
  await app.selectChannel('')
  assert.equal(app.argsSince(mark).at(-1).args.settings.input_channel, null)

  const mono = await createApp({ audioDevices: MIXER, savedDevice: 'mic-1' })
  assert.equal(mono.channelView().hidden, true)
})

test('zapisany kanał przetrwa zapis innego pola, a nowe urządzenie wraca do automatycznego', async () => {
  const app = await createApp({ audioDevices: MIXER, savedDevice: 'mixer', savedChannel: 3 })
  assert.equal(app.channelView().value, '3')
  const lastSaved = () =>
    app.invocations.filter(({ command }) => command === 'save_settings').at(-1).args.settings
  await app.change('app_url')
  assert.equal(lastSaved().input_channel, 3)
  await app.selectAudioDevice('mic-1')
  assert.equal(lastSaved().input_channel, null)
})

test('odrzucony zapis kanału: lista wraca do kanału z dysku', async () => {
  const app = await createApp({
    audioDevices: MIXER,
    savedDevice: 'mixer',
    savedChannel: 3,
    saves: ['error'],
  })
  await app.selectChannel('5')
  assert.equal(app.channelView().value, '3')
})

// Odświeżanie listy urządzeń (#772): lista była czytana tylko przy starcie, więc mikrofon
// podłączony później pojawiał się dopiero po restarcie. Odświeżenie czyta listę ponownie
// i stosuje tę samą regułę co start (audioChoice), bez zapisu na dysk i bez zmiany źródła.
// Mutacje, które muszą psuć te testy: brak przypisania nowej listy, brak renderAudioDevices(),
// zapis ustawień po odczycie, brak oczekiwania na kolejkę zmian, brak blokady podwójnego kliknięcia.

test('odświeżenie listy: odłączone zapisane urządzenie daje zastępstwo, powrót znów je wybiera, bez zapisu', async () => {
  const devices = DEVICES.map((device) => ({ ...device }))
  const app = await createApp({ audioDevices: devices, savedDevice: 'usb-1', savedSource: 'microphone' })
  assert.equal(app.audioDeviceValue(), 'usb-1')
  const mark = app.mark()
  devices.splice(
    devices.findIndex((device) => device.id === 'usb-1'),
    1,
  )
  await app.refreshClick()
  assert.equal(app.audioStatus(), 'Znaleziono urządzeń: 2.')
  assert.deepEqual(app.audioOptionAt(0), {
    value: '',
    text: 'Zapisane urządzenie jest odłączone. Wybierz inne.',
    disabled: true,
  })
  assert.equal(app.audioDeviceValue(), '', 'lista pokazała urządzenie, którego nie ma')
  devices.push({ id: 'usb-1', name: 'Karta USB', is_default: false })
  await app.refreshClick()
  assert.equal(app.audioDeviceValue(), 'usb-1', 'powrót urządzenia nie wybrał go znowu')
  assert.equal(app.audioSource(), 'microphone', 'odświeżenie zmieniło źródło')
  assert.deepEqual(app.commandsSince(mark), ['list_audio_devices', 'list_audio_devices'])
})

test('błąd odczytu listy: poprzednia lista i wybór zostają, fokus się nie przenosi', async () => {
  const app = await createApp({
    audioDevices: DEVICES,
    savedDevice: 'mic-1',
    deviceReads: ['ok', 'error'],
  })
  const before = app.audioOptions()
  app.focusElsewhere()
  await app.refreshClick()
  assert.equal(app.audioStatus(), 'Nie udało się odczytać listy urządzeń. Spróbuj ponownie.')
  assert.deepEqual(app.audioOptions(), before, 'błąd wyczyścił listę')
  assert.equal(app.audioDeviceValue(), 'mic-1')
  assert.equal(app.refreshAriaDisabled(), null, 'przycisk został w stanie odczytu')
  assert.equal(app.refreshFocused(), false, 'fokus przeniesiony na przycisk')
})

test('wybór urządzenia w trakcie odczytu listy wygrywa: odświeżenie czeka na zmianę i nie cofa jej', async () => {
  const app = await createApp({
    audioDevices: DEVICES,
    savedDevice: 'mic-1',
    savedSource: 'microphone',
    deviceReads: ['ok', 'pending'],
    switches: ['pending'],
  })
  const refreshing = app.refreshClick()
  await settle()
  const picking = app.selectAudioDevice('usb-1')
  await settle()
  app.resolveDeviceRead()
  await settle()
  assert.equal(app.audioDeviceValue(), 'usb-1', 'odświeżenie cofnęło nowszy wybór')
  app.resolveSwitch('ok')
  await picking
  await refreshing
  assert.equal(app.audioDeviceValue(), 'usb-1')
  assert.deepEqual(app.savedAudio(), { device: 'usb-1', source: 'microphone' })
})

test('dwa szybkie kliknięcia odświeżenia to jeden odczyt listy', async () => {
  const app = await createApp({ audioDevices: DEVICES, deviceReads: ['ok', 'pending'] })
  const first = app.refreshClick()
  const second = app.refreshClick()
  await settle()
  const reads = () => app.calls.filter((name) => name === 'list_audio_devices').length
  assert.equal(reads(), 2, 'drugie kliknięcie powtórzyło odczyt') // start + pierwsze kliknięcie
  assert.equal(app.refreshAriaDisabled(), 'true')
  assert.equal(app.audioStatus(), 'Odczytuję listę urządzeń…')
  app.resolveDeviceRead()
  await first
  await second
  assert.equal(reads(), 2)
  assert.equal(app.refreshAriaDisabled(), null)
})

test('dwa wybory w trakcie odczytu: odświeżenie czeka na ostatnią zmianę kolejki', async () => {
  const app = await createApp({
    audioDevices: DEVICES,
    savedDevice: 'mic-1',
    savedSource: 'microphone',
    deviceReads: ['ok', 'pending'],
    switches: ['pending', 'pending'],
  })
  let refreshed = false
  const refreshing = app.refreshClick().then(() => {
    refreshed = true
  })
  await settle()
  const first = app.selectAudioDevice('usb-1')
  await settle()
  app.resolveDeviceRead()
  await settle()
  const second = app.selectAudioDevice('jack-1')
  await settle()
  app.resolveSwitch('ok')
  await settle()
  assert.equal(refreshed, false, 'odświeżenie nie czekało na drugą zmianę')
  app.resolveSwitch('ok')
  await first
  await second
  await refreshing
  assert.equal(app.audioDeviceValue(), 'jack-1')
  assert.deepEqual(app.savedAudio(), { device: 'jack-1', source: 'microphone' })
})

test('odświeżenie w trakcie zapisu źródła: radio zostaje na wyborze użytkownika', async () => {
  const app = await createApp({
    audioDevices: DEVICES,
    savedSource: 'microphone',
    deviceReads: ['ok', 'pending'],
    saves: ['pending'],
  })
  app.choice.audio_source = 'file'
  const saving = app.change('audio_source')
  await settle()
  const refreshing = app.refreshClick()
  await settle()
  app.resolveDeviceRead()
  await settle()
  assert.equal(app.audioSource(), 'file', 'odświeżenie cofnęło radio do zapisanego źródła')
  app.resolveSave()
  await saving
  await refreshing
})

test('odświeżenie w trakcie transmisji i testu mikrofonu tylko czyta listę', async () => {
  const app = await createApp({ live: true, audioDevices: DEVICES })
  await app.audioTestClick()
  const mark = app.mark()
  await app.refreshClick()
  assert.deepEqual(app.commandsSince(mark), ['list_audio_devices'])
  assert.equal(app.state(), 'live', 'odświeżenie zmieniło stan transmisji')
})

// Instalacja aktualizacji (#760): restart aplikacji przerywa transmisję, więc blokada obejmuje
// każdy aktywny stan, nie tylko „na żywo”, i dotyczy też potwierdzenia w otwartym oknie.

test('instalacja aktualizacji zablokowana w każdym aktywnym stanie transmisji, nie tylko „na żywo”', async () => {
  const update = { state: 'available', version: '1.2.3', notes: null }
  const connecting = await createApp({ state: 'connecting', update })
  assert.equal(connecting.installDisabled(), true, '„Zainstaluj” działa w trakcie łączenia')
  assert.equal(connecting.installTitle(), 'Nie można instalować podczas transmisji.')

  const failed = await createApp({ state: 'error', update })
  assert.equal(failed.installDisabled(), false, 'błąd transmisji blokuje instalację')
  assert.equal(failed.installTitle(), '')
})

test('koniec transmisji odblokowuje instalację, także przycisk w otwartym oknie', async () => {
  const update = { state: 'available', version: '1.2.3', notes: null }
  const app = await createApp({ live: true, update })
  assert.equal(app.installDisabled(), true)
  app.openInstall()
  assert.equal(app.installDialogOpen(), true)
  assert.equal(app.installDialogDisabled(), true, 'potwierdzenie instalacji aktywne w trakcie transmisji')
  app.endBroadcast()
  app.fireTimer()
  await settle()
  assert.equal(app.installDisabled(), false)
  assert.equal(app.installDialogDisabled(), false)
})

test('transmisja startuje przy otwartym oknie instalacji: powód widoczny, fokus na „Anuluj”', async () => {
  const update = { state: 'available', version: '1.2.3', notes: null }
  const app = await createApp({ update })
  app.openInstall()
  assert.equal(app.installDialogOpen(), true)
  app.focusInstall()
  await app.click()
  assert.equal(app.installDialogDisabled(), true)
  assert.equal(
    app.installDialogText(),
    'Nie można instalować podczas transmisji.',
    'zablokowany przycisk bez widocznego powodu',
  )
  assert.equal(app.dialogFocus(), 'cancel', 'fokus został na zablokowanym przycisku')
  app.endBroadcast()
  app.fireTimer()
  await settle()
  assert.match(app.installDialogText(), /1\.2\.3/, 'pytanie nie wróciło po zakończeniu transmisji')
})

test('zmiana trybu blokuje instalację także w przerwie „Zatrzymane”', async () => {
  const update = { state: 'available', version: '1.2.3', notes: null }
  const app = await createApp({
    live: true,
    update,
    saves: ['pending'],
    startError: 'Brak mikrofonu',
  })
  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  app.confirmDialog()
  await settle()
  await settle()
  assert.equal(app.state(), 'stopped', 'sekwencja nie doszła do przerwy')
  assert.equal(app.installDisabled(), true, '„Zainstaluj” włączone w trakcie zmiany trybu')
  app.resolveSave()
  await changing
  assert.equal(app.installDisabled(), false, 'przycisk został zablokowany po zmianie trybu')
})

test('nagranie: transmisja rusza przed odtwarzaniem, a start bez toru dźwięku się nie zaczyna', async () => {
  const app = await createApp({ translation: 'machine_online', savedSource: 'file' })
  app.playerCalls()
  await app.click()
  assert.deepEqual(app.playerCalls(), ['pause', 'connect', 'play'])

  const broken = await createApp({
    translation: 'machine_online',
    savedSource: 'file',
    playerError: 'brak toru',
  })
  const mark = broken.mark()
  await broken.click()
  assert.deepEqual(broken.commandsSince(mark), [])
  assert.match(broken.status(), /brak toru/)
})

test('nagranie: odmowa zmiany źródła na żywo go nie zatrzymuje, a zmiana trybu rusza je od nowa', async () => {
  const app = await createApp({
    translation: 'machine_online',
    savedSource: 'file',
    live: true,
    saves: ['error'],
  })
  app.playerCalls()
  app.choice.audio_source = 'microphone'
  await app.change('audio_source')
  assert.equal(app.audioSource(), 'file')
  assert.deepEqual(app.playerCalls(), [])

  const changing = requestLiveSwitch(app, 'tunnel')
  await settle()
  app.confirmDialog()
  await changing
  const calls = app.playerCalls()
  assert.equal(calls[0], 'pause')
  assert.equal(calls.at(-1), 'play')
})

test('nagranie: spóźniony link nie podmienia wybranego pliku', async () => {
  const app = await createApp({ savedSource: 'file' })
  app.playerCalls()
  const late = app.clickLoadLink()
  app.pickFile('msza.mp3')
  app.resolveLink()
  await late
  assert.deepEqual(app.playerCalls(), ['load'])
  assert.equal(app.playerStatus(), 'Gotowe: msza.mp3')

  const link = app.clickLoadLink()
  app.resolveLink()
  await link
  assert.equal(app.playerStatus(), 'Gotowe: dźwięk z linku')

  const onAir = app.clickLoadLink()
  await app.click()
  app.playerCalls()
  app.resolveLink()
  await onAir
  assert.deepEqual(app.playerCalls(), [], 'link podmienił nadawane nagranie')
  assert.equal(app.playerStatus(), 'Gotowe: dźwięk z linku. Link pominięty.')
})

test('test mikrofonu wysyła tryb transmisji i pokazuje krok ciszy oraz mowy', async () => {
  const localApp = await createApp({
    translation: 'machine_local',
    audioDevices: DEVICES,
    audioTestReplies: [
      {
        active: true,
        phase: 'silence',
        device_id: 'mic-1',
        elapsed_s: 1,
        duration_s: 10,
        rms_dbfs: null,
        level_ratio: 0,
        complete: false,
        error: null,
      },
      {
        active: true,
        phase: 'speech',
        device_id: 'mic-1',
        elapsed_s: 5,
        duration_s: 10,
        rms_dbfs: -24,
        level_ratio: 0.4,
        complete: false,
        error: null,
      },
    ],
  })
  await localApp.audioTestClick()
  assert.equal(localApp.audioTestMode(), 'machine_local')
  assert.equal(localApp.audioTestView().stepHidden, false)
  assert.match(localApp.audioTestView().step, /Krok 1 z 2.*ciszę/)
  await localApp.runAudioTestPoll()
  assert.match(localApp.audioTestView().step, /Krok 2 z 2.*mów/)

  const orApp = await createApp({
    translation: 'machine_online',
    onlinePreset: 'openrouter_speech',
    audioDevices: DEVICES,
  })
  await orApp.audioTestClick()
  assert.equal(orApp.audioTestMode(), 'openrouter_speech')

  // Trzy modele mają filtr i cięcie z trybu lokalnego (ADR-0164).
  const modelsApp = await createApp({
    translation: 'machine_online',
    onlinePreset: 'openrouter',
    audioDevices: DEVICES,
  })
  await modelsApp.audioTestClick()
  assert.equal(modelsApp.audioTestMode(), 'machine_local')

  const voiceApp = await createApp({ translation: 'voice', audioDevices: DEVICES })
  await voiceApp.audioTestClick()
  assert.equal(voiceApp.audioTestMode(), 'voice')
})

test('zakończony test mikrofonu pokazuje wynik, oś czasu i przyciski odsłuchu zależnie od filtra', async () => {
  const app = await createApp({
    translation: 'machine_local',
    audioDevices: DEVICES,
    audioTestReplies: [
      {
        active: false,
        phase: 'done',
        device_id: 'mic-1',
        elapsed_s: 10,
        duration_s: 10,
        rms_dbfs: null,
        level_ratio: 0,
        complete: true,
        error: null,
        verdict: 'ok',
        verdict_title: 'Słychać dobrze',
        verdict_advice: 'Możesz zaczynać',
        verdict_note: 'Model filtra szumu nie jest pobrany — test wykonano bez filtra.',
        used_filter: false,
        has_raw_audio: true,
        has_filtered_audio: false,
        spans: [{ start_s: 3.5, end_s: 6.5 }],
      },
      {
        active: false,
        phase: 'done',
        device_id: 'mic-1',
        elapsed_s: 10,
        duration_s: 10,
        rms_dbfs: null,
        level_ratio: 0,
        complete: true,
        error: null,
        verdict: 'ok',
        verdict_title: 'Słychać dobrze',
        verdict_advice: 'Możesz zaczynać',
        verdict_note: null,
        used_filter: true,
        has_raw_audio: true,
        has_filtered_audio: true,
        spans: [{ start_s: 3.5, end_s: 6.5 }],
      },
    ],
  })

  await app.audioTestClick()
  let view = app.audioTestView()
  assert.equal(view.resultHidden, false)
  assert.equal(view.timelineHidden, false)
  assert.equal(view.title, 'Słychać dobrze')
  assert.equal(view.advice, 'Możesz zaczynać')
  assert.equal(view.noteHidden, false)
  assert.match(view.note, /bez filtra/)
  assert.equal(view.rawDisabled, false)
  assert.equal(view.filteredHidden, true)
  assert.equal(view.filteredDisabled, true)

  await app.audioTestClick()
  view = app.audioTestView()
  assert.equal(view.noteHidden, true)
  assert.equal(view.filteredHidden, false)
  assert.equal(view.filteredDisabled, false)
})

test('odsłuch testu mikrofonu ignoruje spóźnioną odpowiedź po starcie transmisji i zwalnia ObjectURL', async () => {
  const doneReply = {
    active: false,
    phase: 'done',
    device_id: 'mic-1',
    elapsed_s: 10,
    duration_s: 10,
    rms_dbfs: null,
    level_ratio: 0,
    complete: true,
    error: null,
    verdict: 'ok',
    verdict_title: 'Słychać dobrze',
    verdict_advice: 'Możesz zaczynać',
    verdict_note: null,
    used_filter: false,
    has_raw_audio: true,
    has_filtered_audio: false,
    spans: [{ start_s: 3.5, end_s: 6.5 }],
  }
  const app = await createApp({
    translation: 'voice',
    audioDevices: DEVICES,
    audioTestReplies: [doneReply],
    audioBytesReplies: ['pending'],
  })
  await app.audioTestClick()
  const pendingPlay = app.playRawClick()
  await app.click()
  app.resolveAudioBytes()
  await pendingPlay
  assert.deepEqual(app.playbackState().createdUrls, [])
  assert.equal(app.playbackState().audioInstances.length, 0)

  const app2 = await createApp({
    translation: 'voice',
    audioDevices: DEVICES,
    audioTestReplies: [doneReply],
  })
  await app2.audioTestClick()
  await app2.playRawClick()
  let pb = app2.playbackState()
  assert.equal(pb.createdUrls.length, 1)
  assert.equal(pb.audioInstances[0].played, 1)
  pb.audioInstances[0].handlers.ended()
  assert.deepEqual(app2.playbackState().revokedUrls, [pb.createdUrls[0]])

  await app2.playRawClick()
  pb = app2.playbackState()
  pb.audioInstances[1].handlers.error()
  assert.deepEqual(app2.playbackState().revokedUrls, [pb.createdUrls[0], pb.createdUrls[1]])

  await app2.playRawClick()
  pb = app2.playbackState()
  await app2.click()
  assert.equal(pb.audioInstances[2].paused, 1)
  assert.deepEqual(app2.playbackState().revokedUrls, pb.createdUrls)
})

test('kanał poprzedniego urządzenia nie przechodzi na urządzenie wybrane po nim', async () => {
  const app = await createApp({
    audioDevices: DEVICES,
    savedDevice: 'mic-1',
    savedSource: 'microphone',
    switches: ['pending', 'ok'],
  })
  const first = app.selectAudioDevice('usb-1')
  await settle()
  const channel = app.selectChannel('2')
  const second = app.selectAudioDevice('jack-1')
  app.resolveSwitch('ok')
  await Promise.all([first, channel, second])
  assert.equal(app.savedAudio().device, 'jack-1')
  assert.equal(app.savedChannel(), null, 'numer kanału należał do karty USB')
})

// Wszystkie krótkie kolejności zmian dźwięku i odpowiedzi programu (ADR-0161). Program odpowiada
// na zmianę urządzenia dopiero przy „odpowiedź” albo „odmowa”, czyli dowolnie późno.
const pickDevice = (app, last, device) => {
  if (app.audioSource() !== 'microphone') return null
  Object.assign(last, { device, channel: null, source: 'microphone', refused: false })
  return app.selectAudioDevice(device)
}

const AUDIO_STEPS = {
  'karta USB': (app, last) => {
    return pickDevice(app, last, 'usb-1')
  },
  jack: (app, last) => {
    return pickDevice(app, last, 'jack-1')
  },
  'kanał 2': (app, last) => {
    if (app.audioSource() !== 'microphone') return null
    last.channel = 2
    return app.selectChannel('2')
  },
  plik: (app, last) => {
    last.source = app.choice.audio_source = 'file'
    return app.change('audio_source')
  },
  mikrofon: (app, last) => {
    last.source = app.choice.audio_source = 'microphone'
    return app.change('audio_source')
  },
  odpowiedź: (app) => app.resolveSwitch('ok'),
  odmowa: (app, last) => {
    // Odmowa dla starszego wyboru nic nie zmienia; dla najnowszego wraca stan z dysku.
    if (app.resolveSwitch('error') === last.device) last.refused = true
  },
}

/** Ciągi kroków o długości `length`, w których krok nie powtarza się dwa razy z rzędu. */
function* orders(names, length, before = []) {
  if (before.length === length) {
    yield before
    return
  }
  for (const name of names) {
    if (name !== before.at(-1)) yield* orders(names, length, [...before, name])
  }
}

test('każda kolejność zmian dźwięku kończy się tym samym w oknie i na dysku', async () => {
  for (const order of orders(Object.keys(AUDIO_STEPS), 4)) {
    const app = await createApp({
      audioDevices: DEVICES,
      savedDevice: 'mic-1',
      savedSource: 'microphone',
      switches: ['pending', 'pending', 'pending', 'pending'],
    })
    const last = { device: 'mic-1', source: 'microphone', channel: null, refused: false }
    const changes = []
    for (const name of order) {
      changes.push(AUDIO_STEPS[name](app, last))
      await settle()
    }
    let finished = false
    const all = Promise.all(changes).then(() => (finished = true))
    for (let round = 0; round < 10 && !finished; round += 1) {
      app.resolveSwitch('ok')
      await settle()
    }
    assert.ok(finished, `okno czeka bez końca: ${order.join(', ')}`)
    await all

    const disk = app.savedAudio()
    assert.equal(app.audioSource(), disk.source, `inne źródło w oknie: ${order.join(', ')}`)
    if (disk.source === 'microphone') {
      assert.equal(app.audioDeviceValue(), disk.device, `inne urządzenie: ${order.join(', ')}`)
    }
    if (last.refused) continue
    assert.deepEqual(
      { ...disk, channel: app.savedChannel() },
      { device: last.device, source: last.source, channel: last.channel },
      `przepadł ostatni wybór: ${order.join(', ')}`,
    )
  }
})

test('błąd wisi na górze okna do zamknięcia, a odpytywanie go nie przywraca', async () => {
  const failed = { state: 'error', error: 'Serwer odrzucił token.', mode: 'server' }
  const app = await createApp({ translation: 'voice', live: true })
  const poll = async () => {
    app.queueStatus(failed)
    assert.ok(app.fireTimer(), 'okno nie pyta o stan')
    await settle()
  }
  await poll()
  assert.match(app.toast(), /Serwer odrzucił token/)

  app.closeToast()
  await poll()
  assert.equal(app.toast(), null, 'zamknięte powiadomienie wróciło')
  assert.equal(app.state(), 'error')
})

test('ten sam błąd startu pokazuje się znowu po ponownej próbie', async () => {
  const app = await createApp({ translation: 'voice', startError: 'Brak mikrofonu' })
  await app.click()
  assert.equal(app.toast(), 'Brak mikrofonu')
  app.closeToast()
  assert.equal(app.toast(), null)
  await app.click()
  assert.equal(app.toast(), 'Brak mikrofonu')
})

/** Okno po transmisji zakończonej błędem; kontroler dalej trzyma ten błąd. */
async function appAfterFailure(options) {
  const failed = { state: 'error', error: 'Stary błąd transmisji', mode: 'server' }
  const app = await createApp({ live: true, ...options })
  app.queueStatus(failed)
  app.fireTimer()
  await settle()
  assert.equal(app.toast(), failed.error)
  return { app, failed }
}

test('nieudana ponowna próba pokazuje nowy błąd, a nie poprzedni', async () => {
  const { app, failed } = await appAfterFailure({ translation: 'machine_local', enginesError: 'Brak modelu' })
  app.queueStatus(failed)
  await app.click()
  assert.equal(app.toast(), 'Brak modelu')
})

test('błąd zapisu i udany zapis nie kasują powodu zakończenia transmisji', async () => {
  const { app, failed } = await appAfterFailure({ translation: 'voice', saves: ['error', 'ok'] })
  await app.change('distribution')
  assert.match(app.toast(), /Stary błąd transmisji/)
  assert.notEqual(app.toast(), failed.error, 'błąd zapisu nie jest widoczny')
  await app.change('distribution')
  assert.equal(app.toast(), failed.error)
})

test('ten sam błąd drugiej próby zostaje po udanym zapisie', async () => {
  const { app, failed } = await appAfterFailure({ translation: 'voice', startError: 'Stary błąd transmisji' })
  app.queueStatus(failed)
  await app.click()
  assert.equal(app.toast(), failed.error)
  await app.change('distribution')
  assert.equal(app.toast(), failed.error)
})

test('start, który od razu kończy się tym samym błędem, znowu go pokazuje', async () => {
  const { app, failed } = await appAfterFailure({
    translation: 'voice',
    startResult: 'Stary błąd transmisji',
  })
  await app.click()
  assert.equal(app.state(), 'error')
  assert.equal(app.toast(), failed.error)
})
