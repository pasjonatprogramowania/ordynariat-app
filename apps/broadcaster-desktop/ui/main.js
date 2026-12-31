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
} from './broadcast-status.js'
import { CHECK_POLL_MS, describeComputerCheck, shouldAutoCheck, startNote } from './computer-check.js'
import {
  GEMINI_VOICES,
  formFromSettings,
  isPaidPreset,
  needsReorder,
  needsWorkersAccount,
  settingsFromForm,
  showsCustomStages,
  showsMultiLangHint,
  presetCost,
  visibleKeyFields,
  visibleVoiceFields,
  voiceHint,
} from './online-stages.js'
import { createPlayer } from './player.js'
import { describeResources } from './resources.js'
import { countSteps, describeStep, sessionName } from './session-steps.js'

const invoke = window.__TAURI__?.core?.invoke

const form = document.querySelector('#settings')
const status = document.querySelector('#status')
const version = document.querySelector('#version')
const toggleTheme = document.querySelector('#toggle-theme')
const deviceSource = document.querySelector('#device-source')
const fileSource = document.querySelector('#file-source')
const playerFile = document.querySelector('#player-file')
const playerLink = document.querySelector('#player-link')
const loadLink = document.querySelector('#load-link')
const playerStatus = document.querySelector('#player-status')
const stepsBox = document.querySelector('#steps')
const stepsList = document.querySelector('#steps-list')
const stepsEmpty = document.querySelector('#steps-empty')
const logFolder = document.querySelector('#log-folder')
const logError = document.querySelector('#log-error')
const saveAudio = document.querySelector('#save-audio')
const integratedGpu = document.querySelector('#integrated-gpu')
const openLogFolder = document.querySelector('#open-log-folder')
/** Co ile otwarta lista kroków pyta o nowe fragmenty. Rozpoznanie i tłumaczenie trwają
 * krócej niż sekundę, więc rzadsze pytanie pokazywało tam zwykle zero. */
const STEPS_POLL_MS = 250
const resourcesBox = document.querySelector('#resources')
const resourcesChips = document.querySelector('#resources-chips')
const resourcesList = document.querySelector('#resources-list')
const resourcesNote = document.querySelector('#resources-note')
/** Odczyt karty uruchamia `nvidia-smi`, więc pytamy rzadko i tylko przy otwartej sekcji. */
const RESOURCES_POLL_MS = 3000
const audioDevice = document.querySelector('#audio-device')
const inputChannel = document.querySelector('#input-channel')
const inputChannelField = document.querySelector('#input-channel-field')
const audioSourceSummary = document.querySelector('#audio-source-summary')
const refreshAudioDevices = document.querySelector('#refresh-audio-devices')
const audioDevicesStatus = document.querySelector('#audio-devices-status')
const serverToken = document.querySelector('#server-token')
const saveToken = document.querySelector('#save-token')
const clearToken = document.querySelector('#clear-token')
const tokenStatus = document.querySelector('#token-status')
const broadcastState = document.querySelector('#broadcast-state')
const broadcastWarning = document.querySelector('#broadcast-warning')
const errorToast = document.querySelector('#error-toast')
const errorToastText = document.querySelector('#error-toast-text')
const errorToastClose = document.querySelector('#error-toast-close')
const toggleBroadcast = document.querySelector('#toggle-broadcast')
const tunnelBox = document.querySelector('#tunnel-box')
const tunnelUrl = document.querySelector('#tunnel-url')
const copyTunnel = document.querySelector('#copy-tunnel')
const appUrl = document.querySelector('#app-url')
const serverUrl = document.querySelector('#server-url')
const pairingQr = document.querySelector('#pairing-qr')
const pairingQrLarge = document.querySelector('#pairing-qr-large')
const pairingHint = document.querySelector('#pairing-hint')
const pairingUrl = document.querySelector('#pairing-url')
const pairingDialog = document.querySelector('#pairing-dialog')
const enlargePairing = document.querySelector('#enlarge-pairing')
const copyPairing = document.querySelector('#copy-pairing')
const refreshPairingButton = document.querySelector('#refresh-pairing')
const previewMachine = document.querySelector('#preview-machine')
const previewVoice = document.querySelector('#preview-voice')
const previewSource = document.querySelector('#preview-source')
const previewTranslated = document.querySelector('#preview-translated')
const previewLatency = document.querySelector('#preview-latency')
const voiceMeter = document.querySelector('#preview-voice .meter')
const voiceMeterFill = document.querySelector('#voice-meter-fill')
const voiceLevelText = document.querySelector('#voice-level-text')
const statSent = document.querySelector('#stat-sent')
const statDropped = document.querySelector('#stat-dropped')
const statFailed = document.querySelector('#stat-failed')
const audioTestStart = document.querySelector('#start-audio-test')
const audioTestStop = document.querySelector('#stop-audio-test')
const audioTestStatus = document.querySelector('#audio-test-status')
const audioTestStep = document.querySelector('#audio-test-step')
const audioTestMeter = document.querySelector('#audio-test-meter')
const audioTestFill = document.querySelector('#audio-test-fill')
const audioTestTimeline = document.querySelector('#audio-test-timeline')
const audioTestResult = document.querySelector('#audio-test-result')
const audioTestVerdictTitle = document.querySelector('#audio-test-verdict-title')
const audioTestVerdictAdvice = document.querySelector('#audio-test-verdict-advice')
const audioTestVerdictNote = document.querySelector('#audio-test-verdict-note')
const playAudioRaw = document.querySelector('#play-audio-raw')
const playAudioFiltered = document.querySelector('#play-audio-filtered')
let audioTestPlayback = null
let audioTestObjectUrl = null
let audioTestPlaybackSeq = 0
const onlineKeysSection = document.querySelector('#online-keys-section')
const localModelsSection = document.querySelector('#local-models-section')
const keyringWarning = document.querySelector('#keyring-warning')
const customStages = document.querySelector('#custom-stages')
const onlineStt = document.querySelector('#online-stt')
const onlineMt = document.querySelector('#online-mt')
const onlineTts = document.querySelector('#online-tts')
const workersAccountId = document.querySelector('#workers-account-id')
const onlineSecrets = document.querySelector('#online-secrets')
const sourceLang = document.querySelector('#source-lang')
const sourceLangHint = document.querySelector('#source-lang-hint')
const targetLang = document.querySelector('#target-lang')
const voiceInputs = {
  gemini: document.querySelector('#online-voice-gemini'),
  google_cloud: document.querySelector('#online-voice-google-cloud'),
  inworld: document.querySelector('#online-voice-inworld'),
}
const voiceHints = {
  gemini: document.querySelector('#online-voice-gemini-hint'),
  google_cloud: document.querySelector('#online-voice-google-cloud-hint'),
  inworld: document.querySelector('#online-voice-inworld-hint'),
}

// Lista głosów Gemini z jednego miejsca (online-stages.js); „Domyślny” jest w HTML.
for (const name of GEMINI_VOICES) {
  const option = document.createElement('option')
  option.value = name
  option.textContent = name
  voiceInputs.gemini.append(option)
}
const gpuStatus = document.querySelector('#gpu-status')
const modelsList = document.querySelector('#models-list')
const modelsTotal = document.querySelector('#models-total')
const downloadModels = document.querySelector('#download-models')
const downloadAllModels = document.querySelector('#download-all-models')
const cancelModels = document.querySelector('#cancel-models')
const modelsProgress = document.querySelector('#models-progress')
const modelsProgressFill = modelsProgress.querySelector('.meter-fill')
const modelsProgressText = document.querySelector('#models-progress-text')
const startCheck = document.querySelector('#start-computer-check')
const stopCheck = document.querySelector('#stop-computer-check')
const checkStatus = document.querySelector('#computer-check-status')
const checkAdvice = document.querySelector('#computer-check-advice')
const translationPauseBox = document.querySelector('#translation-pause')
const toggleTranslationPause = document.querySelector('#toggle-translation-pause')
const updaterVersion = document.querySelector('#updater-version')
const checkUpdates = document.querySelector('#check-updates')
const installUpdate = document.querySelector('#install-update')
const updateStatus = document.querySelector('#update-status')
const updateNotes = document.querySelector('#update-notes')
const updateDialog = document.querySelector('#update-dialog')
const updateDialogText = document.querySelector('#update-dialog-text')
const updateDialogInstall = document.querySelector('#update-dialog-install')
const updateDialogCancel = document.querySelector('#update-dialog-cancel')
const distributionDialog = document.querySelector('#distribution-dialog')
const distributionDialogTitle = document.querySelector('#distribution-dialog-title')
const distributionDialogText = document.querySelector('#distribution-dialog-text')
const distributionDialogConfirm = document.querySelector('#distribution-dialog-confirm')
const distributionDialogCancel = document.querySelector('#distribution-dialog-cancel')

const TOKEN_KEY = 'broadcaster_token'
const SECRET_KEYS = [
  'soniox_api_key',
  'openrouter_api_key',
  'workers_ai_api_key',
  'inworld_api_key',
  'google_cloud_api_key',
  'gemini_api_key',
]
const AUDIO_TEST_POLL_MS = 250

let previousDistribution = 'server'
// Tryb ostatnio zapisany na dysku: po nieudanej zmianie trybu radio wraca do niego.
let savedDistribution = 'server'
// Tryb, na który trwa zmiana w transmisji (okno pyta albo sekwencja biegnie); null = nic nie trwa.
let distributionSwitchTo = null
// Rozstrzygnięcie otwartego okna zmiany trybu: true tylko po „Zmień tryb”.
let resolveDistributionChoice = null
let currentSettings = null
let audioDevices = []
// Trwa odczyt listy na żądanie: drugie kliknięcie nie powtarza odczytu.
let readingAudioDevices = false
// Urządzenie wybrane lub wyczyszczone w tej sesji (`undefined` = zostaje wartość z dysku).
let pickedDeviceId
// Kanał wybrany w tej sesji (`null` = automatycznie, `undefined` = zostaje wartość z dysku).
let pickedChannel
let audioTestTimer = null
let modelsRefreshTimer = null
let checkTimer = null
// Pobieranie zaczęte w tym oknie: po jego końcu próba komputera może ruszyć sama.
let downloadStarted = false
let translationPaused = false
let availableUpdate = null
let updateInstalling = false
let updateCheckDisabled = false
// Ostatni zapis formularza: start transmisji czeka na niego (patrz startBroadcast).
let pendingSave = Promise.resolve(true)
// Odpytywanie stanu: jedna prośba naraz, a starsza odpowiedź nie nadpisuje nowszej.
let statusPollTimer = null
let statusPollSeq = 0
let statusPollInFlight = false
// Ostatni klucz danych, od których zależy kod parowania (bez zbędnych odświeżeń).
let lastPairingKey = ''

/** Dwa niezależne błędy we wspólnym powiadomieniu: ostatniej czynności i transmisji. */
let actionError = ''
let broadcastError = ''
/** Ostatni błąd transmisji ze stanu: odpytywanie nie otwiera ponownie zamkniętego. */
let seenBroadcastError = ''

function renderErrors() {
  const text = [...new Set([actionError, broadcastError])].filter(Boolean).join('\n')
  if (errorToastText.textContent !== text) errorToastText.textContent = text
  errorToast.hidden = !text
}

/** Komunikat na dole okna. Zastępuje błąd poprzedniej czynności, ale nie błąd transmisji. */
function setStatus(text) {
  status.textContent = text
  actionError = ''
  renderErrors()
}

/** Błąd czynności na górze okna: do zamknięcia krzyżykiem albo do następnej udanej. */
function showError(text) {
  status.textContent = ''
  actionError = text
  renderErrors()
}

/** Błąd transmisji ze stanu: do zamknięcia krzyżykiem, ponownego startu albo zmiany stanu. */
function applyBroadcastError(text) {
  if (text === seenBroadcastError) return
  seenBroadcastError = text
  broadcastError = text
  // Otwarte okno z kodem QR zasłania powiadomienie i blokuje jego krzyżyk.
  if (text && pairingDialog.open) pairingDialog.close()
  renderErrors()
}

function closeErrors() {
  const focused = document.activeElement === errorToastClose
  actionError = ''
  broadcastError = ''
  renderErrors()
  if (focused) toggleBroadcast.focus({ preventScroll: true })
}

function currentDistribution() {
  return form.querySelector('input[name="distribution"]:checked')?.value ?? 'server'
}

function renderQr(target, svg) {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  if (doc.documentElement.nodeName !== 'svg') return
  target.replaceChildren(doc.documentElement)
}

function pairingHintText(pairing) {
  const tunnel = currentDistribution() === 'tunnel'
  const app = appUrl.value.trim()
  if (app && !app.startsWith('https://')) {
    return 'Adres aplikacji pielgrzyma musi zaczynać się od https:// — bez niego kod nie otworzy strony „Msza na żywo”.'
  }
  if (!pairing.url) {
    return tunnel
      ? 'Kod pojawi się po rozpoczęciu transmisji w trybie Tunel.'
      : 'Wpisz adres aplikacji pielgrzyma (https://…), aby wygenerować kod trybu Serwer.'
  }
  if (tunnel && !pairing.url.includes('/msza?')) {
    return 'Kod zawiera sam adres strumienia — zeskanuje go aplikacja. Wpisz adres aplikacji pielgrzyma, aby działał też aparat telefonu.'
  }
  return 'Pielgrzym skanuje kod w aplikacji („Skanuj kod QR”) albo aparatem telefonu.'
}

// Kod parowania (ADR-0114): link /msza?adres=… (Tunel) albo /msza?zrodlo=serwer (Serwer).
function applyPairing(pairing) {
  const ready = Boolean(pairing.url && pairing.qr_svg)
  pairingUrl.value = pairing.url ?? ''
  if (ready) {
    renderQr(pairingQr, pairing.qr_svg)
    renderQr(pairingQrLarge, pairing.qr_svg)
  } else {
    pairingQr.replaceChildren()
    pairingQrLarge.replaceChildren()
    if (pairingDialog.open) pairingDialog.close()
  }
  enlargePairing.disabled = !ready
  copyPairing.disabled = !ready
  pairingHint.textContent = pairingHintText(pairing)
}

async function refreshPairing() {
  if (!invoke) return
  try {
    applyPairing(
      await invoke('get_pairing', { mode: currentDistribution(), appUrl: appUrl.value.trim() || null }),
    )
  } catch (error) {
    showError(String(error))
  }
}

function currentTranslation() {
  return form.querySelector('input[name="translation"]:checked')?.value ?? 'machine_online'
}

/** Bieżące wartości wyboru usług online (te same nazwy pól co OnlineStages). */
function onlineValues() {
  return {
    preset: form.querySelector('input[name="online_preset"]:checked')?.value ?? 'gemini',
    stt: onlineStt.value,
    mt: onlineMt.value,
    tts: onlineTts.value,
    source_lang: sourceLang.value,
    target_lang: targetLang.value,
    voices: {
      gemini: voiceInputs.gemini.value,
      google_cloud: voiceInputs.google_cloud.value,
      inworld: voiceInputs.inworld.value,
    },
    workers_ai_account_id: workersAccountId.value,
  }
}

// Widoczność pól zależy od wyboru usług; ukryte pola zachowują swoje wartości.
// Widoczne klucze idą w kolejności etapów zaraz po wyborze.
function syncOnlineSections() {
  const values = onlineValues()
  customStages.hidden = !showsCustomStages(values.preset)
  if (sourceLangHint) sourceLangHint.hidden = !showsMultiLangHint(values)
  workersAccountId.closest('.field').hidden = !needsWorkersAccount(values)
  syncSecretRows(visibleKeyFields(values))
  const voices = visibleVoiceFields(values)
  for (const [provider, input] of Object.entries(voiceInputs)) {
    input.closest('.voice-field').hidden = !voices.includes(provider)
    voiceHints[provider].textContent = voiceHint(values, provider)
  }
}

// Kolejność wierszy kluczy zmienia tylko kolejność widocznych.
// Przenoszenie węzłów DOM (append) przy każdej synchronizacji gubiło klik „Zapisz”,
// bo blur pola wywoływał change tuż przed kliknięciem.
function syncSecretRows(keys) {
  const rows = keys.map(secretRow).filter(Boolean)
  const visible = [...onlineSecrets.querySelectorAll('.secret')]
    .filter((row) => keys.includes(row.dataset.key))
    .map((row) => row.dataset.key)
  if (needsReorder(visible, keys)) {
    for (const row of rows) onlineSecrets.append(row)
  }
  for (const row of onlineSecrets.querySelectorAll('.secret')) {
    row.hidden = !keys.includes(row.dataset.key)
  }
}

function syncPreviewMode(mode = currentTranslation()) {
  const voice = mode === 'voice'
  previewMachine.hidden = voice
  previewVoice.hidden = !voice
}

function syncTranslationSections({ toggleEngines = false } = {}) {
  const mode = currentTranslation()
  const online = mode === 'machine_online'
  const local = mode === 'machine_local'
  onlineKeysSection.hidden = !online
  localModelsSection.hidden = !local
  syncTranslationPause()
  if (online) refreshSecretStatuses()
  if (local) {
    refreshGpuStatus()
    refreshLocalModels()
    refreshComputerCheck()
  }
  if (toggleEngines) {
    if (local) startLocalEngines()
    else stopLocalEngines()
  }
}

async function startLocalEngines() {
  if (!invoke) return
  modelsProgressText.textContent = 'Uruchamianie silników lokalnych (pierwszy raz pobiera binarki)…'
  try {
    await invoke('start_local_engines')
    modelsProgressText.textContent = 'Silniki lokalne uruchomione.'
  } catch (error) {
    modelsProgressText.textContent = String(error)
  }
}

/** Czy ustawienia są zapisane. Nieudany zapis ponawiamy raz: formularz mógł się poprawić. */
async function settingsSaved() {
  // Zmiana źródła dźwięku zapisuje się dopiero po trwającym przełączeniu urządzenia.
  await audioSwitchQueue
  return (await pendingSave) || saveSettings()
}

/** Czy start uruchomi zestaw płatny za godzinę. */
function startsPaidMode() {
  return currentTranslation() === 'machine_online' && isPaidPreset(onlineValues().preset)
}

/** Tryb lokalny: silniki muszą działać przed transmisją (działające zostają bez zmian). */
async function startBroadcast(mode) {
  clearAudioTestPlayback()
  // Zapis mógł zostać odrzucony (np. błędny identyfikator konta): nie startuj
  // ze starymi ustawieniami z dysku, gdy okno pokazuje nowe. Wciąż błędny
  // formularz pokaże błąd i nie wystartuje (nigdy ciche nic).
  if (!(await settingsSaved())) return null
  if (currentTranslation() === 'machine_local') {
    setStatus('Uruchamianie silników lokalnych…')
    await invoke('start_local_engines')
    // Formularz mógł być edytowany w czasie startu silników: zapis mógł zostać odrzucony.
    if (!(await settingsSaved())) return null
    setStatus(`Silniki lokalne uruchomione. ${await computerCheckNote()}`.trim())
  }
  // Start w Rust wraca dopiero po całym starcie (nawet kilkadziesiąt sekund): krótkie
  // odpytanie pokaże „Łączenie…” i „Anuluj”, zanim przyjdzie odpowiedź.
  scheduleStatusPoll(BROADCAST_BUSY_POLL_MS)
  const started = await invoke('start_broadcast', {
    mode,
    cloudflaredBin: null,
    startedAt: sessionName(),
  })
  // Nagranie rusza dopiero teraz, więc początek mszy nie przepada w czasie łączenia.
  // Start anulowany w trakcie łączenia nie może włączyć nagrania.
  if (usesPlayer() && isBroadcastActive(started)) player.play().catch((error) => showError(String(error)))
  return started
}

async function stopLocalEngines() {
  if (!invoke) return
  try {
    await invoke('stop_local_engines')
  } catch (error) {
    showError(String(error))
  }
}

/** Co jest w odtwarzaczu: nazwa pliku albo opis linku. */
let playerLabel = ''
/** Rośnie przy każdym wyborze nagrania i starcie: spóźniony link nie podmienia dźwięku. */
let recordingSeq = 0

const player = createPlayer({
  media: document.querySelector('#player'),
  volume: document.querySelector('#player-volume'),
  onSamples(samples) {
    // Poza transmisją dźwięk zostaje w odtwarzaczu.
    if (!invoke || !usesPlayer() || !isBroadcastActive({ state: broadcastState.dataset.state })) return
    invoke('push_player_audio', samples.buffer).catch((error) => showError(String(error)))
  },
  onReady() {
    playerStatus.textContent = `Gotowe: ${playerLabel}`
  },
  onError(error) {
    playerStatus.textContent = String(error)
  },
})

// Pauza tłumaczenia („Wycisz tłumaczenie (pieśń/cisza)”) widoczna tylko w trybie
// maszynowym podczas transmisji; strumień dla słuchaczy działa dalej.
function syncTranslationPause() {
  const machine = currentTranslation() !== 'voice'
  translationPauseBox.hidden = !(machine && broadcastState.dataset.state === 'live')
}

function renderTranslationPause() {
  toggleTranslationPause.setAttribute('aria-pressed', String(translationPaused))
  toggleTranslationPause.textContent = translationPaused
    ? 'Wznów tłumaczenie'
    : 'Wycisz tłumaczenie (pieśń/cisza)'
}

async function setTranslationPaused(paused) {
  translationPaused = paused
  renderTranslationPause()
  if (!invoke) return
  try {
    translationPaused = await invoke('set_translation_paused', { paused })
  } catch (error) {
    showError(String(error))
  }
  renderTranslationPause()
}

function isTextField(target) {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

function applyPreview(preview) {
  if (!preview) return
  // Tryb z potoku wygrywa dla głosu; przy maszynie liczy się wybór użytkownika.
  syncPreviewMode(preview.mode === 'voice' ? 'voice' : currentTranslation())

  previewSource.textContent = preview.source_text || '—'
  previewTranslated.textContent = preview.translated_text || '—'
  previewLatency.textContent = preview.latency_ms > 0 ? `${preview.latency_ms} ms` : '—'

  const ratio = Number.isFinite(preview.level_ratio) ? preview.level_ratio : 0
  const percent = Math.round(Math.min(1, Math.max(0, ratio)) * 100)
  voiceMeterFill.style.width = `${percent}%`
  voiceMeter.setAttribute('aria-valuenow', String(percent))
  voiceLevelText.textContent = preview.rms_dbfs == null ? 'cisza' : `${preview.rms_dbfs.toFixed(1)} dBFS`

  statSent.textContent = String(preview.sent)
  statDropped.textContent = String(preview.dropped)
  statFailed.textContent = String(preview.failed)
  statDropped.parentElement.classList.toggle('warn', preview.dropped > 0)
}

async function refreshPreview() {
  if (!invoke) return
  try {
    applyPreview(await invoke('get_preview'))
  } catch {
    // Podgląd jest informacyjny; błąd nie blokuje transmisji.
  }
}

// Ostrzeżenie nie jest ogłaszany ponownie, gdy odpytanie przyniosło ten sam tekst.
function renderBroadcastMessage(element, text) {
  if (element.textContent !== text) element.textContent = text
  element.hidden = !text
}

/** Pokazuje status transmisji; zwraca opis (etykieta, ton, komunikat, akcja przycisku). */
function applyStatus(broadcast) {
  const view = describeBroadcastState(broadcast)
  const state = broadcast?.state ?? ''
  const wasActive = isBroadcastActive({ state: broadcastState.dataset.state })
  broadcastState.textContent = view.label
  broadcastState.dataset.state = state
  broadcastState.className = `badge badge-${view.tone}`
  toggleBroadcast.textContent = view.buttonLabel
  toggleBroadcast.dataset.action = view.buttonAction
  // Podczas łączenia ten sam przycisk anuluje start; zmiana trybu trzyma go zablokowanego.
  if (view.isBusy && distributionSwitchTo === null) toggleBroadcast.disabled = false
  toggleBroadcast.setAttribute('aria-busy', String(view.isBusy))
  renderBroadcastMessage(broadcastWarning, view.tone === 'warning' ? view.message : '')
  applyBroadcastError(view.tone === 'error' ? view.message : '')

  // Bez transmisji o radiu decyduje zapisany formularz: kontroler trzyma tryb ostatniej
  // sesji (domyślnie serwer), więc jego odpytanie nie może nadpisywać wyboru operatora.
  if (isBroadcastActive(broadcast)) {
    const modeInput = form.querySelector(`input[name="distribution"][value="${broadcast?.mode}"]`)
    if (modeInput) modeInput.checked = true
    if (broadcast?.mode) previousDistribution = broadcast.mode
  }

  // Działających silników program nie przestawi w trakcie transmisji, więc wybór byłby pozorny.
  integratedGpu.disabled = isBroadcastActive(broadcast)

  if (broadcast?.tunnel_url) {
    tunnelBox.hidden = false
    tunnelUrl.value = broadcast.tunnel_url
  } else {
    tunnelBox.hidden = true
    tunnelUrl.value = ''
  }

  if (state !== 'live' && translationPaused) {
    // Zatrzymanie transmisji zdejmuje pauzę także w kontrolerze (Rust).
    translationPaused = false
    renderTranslationPause()
  }
  // Wyjście z trybu lokalnego w trakcie transmisji nie zatrzymuje silników: robi to jej koniec.
  const ended = wasActive && !isBroadcastActive(broadcast) && distributionSwitchTo === null
  if (ended && currentTranslation() !== 'machine_local') stopLocalEngines()
  if (ended) player.pause()
  syncTranslationPause()
  syncUpdateControls()
  // Tryb parowania to tryb widoczny w oknie: przy transmisji z jej statusu (radio już go
  // pokazuje), bez transmisji z formularza.
  const pairingKey = `${state}|${currentDistribution()}|${broadcast?.tunnel_url}`
  if (pairingKey !== lastPairingKey) {
    lastPairingKey = pairingKey
    refreshPairing()
  }
  return view
}

/** Wybrane urządzenie wejściowe: decyzja z tej sesji albo wartość zapisana na dysku. */
function selectedDeviceId() {
  if (pickedDeviceId !== undefined) return pickedDeviceId
  return currentSettings?.selected_device_id ?? null
}

/** Ustawienia z formularza (dokładnie pola `Settings` w Rust). */
function formSettings() {
  const data = new FormData(form)
  return {
    audio_source: data.get('audio_source') ?? 'microphone',
    translation: data.get('translation') ?? 'machine_online',
    distribution: data.get('distribution') ?? 'server',
    // Pokazane zastępstwo nie jest wyborem: bez kliknięcia urządzenia idzie to, co na dysku.
    selected_device_id: selectedDeviceId(),
    input_channel: pickedChannel === undefined ? (currentSettings?.input_channel ?? null) : pickedChannel,
    online: settingsFromForm(onlineValues()),
    app_url: appUrl.value.trim() || null,
    server_url: serverUrl.value.trim() || null,
    save_audio: saveAudio.checked,
    integrated_gpu: integratedGpu.checked,
  }
}

/** Zapisuje formularz; zwraca fałsz, gdy Rust odrzucił ustawienia (błąd widać w powiadomieniu). */
function saveSettings() {
  if (!invoke) return Promise.resolve(true)
  const settings = formSettings()
  pendingSave = (async () => {
    try {
      await invoke('save_settings', { settings })
      // Okno i kolejne decyzje (np. przywrócenie po odmowie) mają widzieć to, co jest na dysku.
      currentSettings = settings
      savedDistribution = settings.distribution
      setStatus('Zapisano.')
      return true
    } catch (error) {
      showError(String(error))
      return false
    }
  })()
  return pendingSave
}

async function refreshTokenStatus() {
  if (!invoke) return
  try {
    const hasToken = await invoke('has_secret', { key: TOKEN_KEY })
    tokenStatus.textContent = hasToken ? 'Token zapisany' : 'Brak tokenu'
  } catch {
    tokenStatus.textContent = 'Brak tokenu'
  }
}

async function loadSettings() {
  if (!invoke) {
    setStatus('Uruchom aplikację przez Tauri.')
    return
  }
  try {
    currentSettings = await invoke('load_settings')
    pickedDeviceId = undefined
    pickedChannel = undefined
    // Tylko pola radio: wartości tekstowe (np. app_url) nie mogą trafić do selektora CSS.
    // Starsze ustawienia miały osobne źródła „usb” i „jack”: Rust zwraca dla nich „microphone”.
    for (const key of ['audio_source', 'translation', 'distribution']) {
      const input = form.querySelector(`input[name="${key}"][value="${currentSettings[key]}"]`)
      if (input) input.checked = true
    }
    saveAudio.checked = currentSettings.save_audio === true
    integratedGpu.checked = currentSettings.integrated_gpu === true
    const online = formFromSettings(currentSettings.online)
    for (const input of form.querySelectorAll('input[name="online_preset"]')) {
      input.checked = input.value === online.preset
    }
    onlineStt.value = online.stt
    onlineMt.value = online.mt
    onlineTts.value = online.tts
    workersAccountId.value = online.workers_ai_account_id
    sourceLang.value = online.source_lang
    targetLang.value = online.target_lang
    voiceInputs.gemini.value = online.voices.gemini
    voiceInputs.google_cloud.value = online.voices.google_cloud
    voiceInputs.inworld.value = online.voices.inworld
    appUrl.value = currentSettings.app_url ?? ''
    serverUrl.value = currentSettings.server_url ?? ''
    previousDistribution = currentDistribution()
    savedDistribution = currentDistribution()
    syncOnlineSections()
    syncTranslationSections()
    setStatus('Ustawienia zapisane na tym komputerze.')
  } catch {
    showError('Nie udało się wczytać ustawień.')
  }
}

async function loadAudioDevices() {
  if (!invoke) return
  try {
    audioDevices = await invoke('list_audio_devices')
  } catch {
    audioDevices = []
  }
}

/**
 * Bez wybranego urządzenia start bierze domyślne wejście systemu, a ono mogło się zmienić od
 * otwarcia okna (np. po podłączeniu karty USB): okno czyta je ponownie, żeby pokazać prawdę.
 */
async function refreshDefaultDevice() {
  await audioSwitchQueue
  if (audioChoice(currentSettings, audioDevices).reason !== 'system-default') return
  try {
    audioDevices = await invoke('list_audio_devices')
    renderAudioDevices()
  } catch {
    // Błąd odczytu nie blokuje startu: zostaje poprzednia lista.
  }
}

/**
 * Czyta listę urządzeń na żądanie (mikrofon podłączony po starcie).
 * Błąd zostawia poprzednią listę i wybór; nic nie jest zapisywane na dysk.
 */
async function refreshAudioDeviceList() {
  if (!invoke || readingAudioDevices) return
  readingAudioDevices = true
  refreshAudioDevices.setAttribute('aria-disabled', 'true')
  audioDevicesStatus.textContent = 'Odczytuję listę urządzeń…'
  try {
    const devices = await invoke('list_audio_devices')
    // Zmiana urządzenia mogła trwać w czasie odczytu: po niej lista pokaże
    // najnowszy wybór użytkownika, a nie starszy stan z dysku.
    let queue
    do {
      queue = audioSwitchQueue
      await queue
    } while (queue !== audioSwitchQueue)
    audioDevices = devices
    renderAudioDevices()
    audioDevicesStatus.textContent = `Znaleziono urządzeń: ${audioDevices.length}.`
  } catch {
    audioDevicesStatus.textContent = 'Nie udało się odczytać listy urządzeń. Spróbuj ponownie.'
  } finally {
    readingAudioDevices = false
    refreshAudioDevices.removeAttribute('aria-disabled')
  }
}

/** Opcja-zastępstwo listy urządzeń: pusta, wyłączona, pokazuje, dlaczego nie ma wyboru. */
function placeholderDeviceOption(label) {
  const option = document.createElement('option')
  option.value = ''
  option.textContent = label
  option.disabled = true
  return option
}

/** Opcja listy `<select>`. */
function selectOption(value, label) {
  const option = document.createElement('option')
  option.value = value
  option.textContent = label
  return option
}

/** Pokazuje wybór kanału, gdy urządzenie ma ich więcej niż jeden. */
function renderInputChannels() {
  const { count, selected } = channelChoice(currentSettings, audioDevices)
  inputChannelField.hidden = count < 2
  inputChannel.replaceChildren()
  inputChannel.append(selectOption('', 'Automatycznie'))
  for (let channel = 1; channel <= count; channel += 1) {
    inputChannel.append(selectOption(String(channel), `Kanał ${channel}`))
  }
  inputChannel.value = selected === null ? '' : String(selected)
}

function renderAudioDevices() {
  syncAudioSource()
  renderInputChannels()
  audioSourceSummary.textContent = describeAudioSource(currentSettings, audioDevices)
  audioDevice.replaceChildren()
  audioDevice.disabled = audioDevices.length === 0
  if (audioDevices.length === 0) {
    audioDevice.append(selectOption('', 'Brak urządzeń wejściowych'))
    return
  }
  const choice = audioChoice(currentSettings, audioDevices)
  if (choice.reason === 'saved-missing') {
    audioDevice.append(placeholderDeviceOption('Zapisane urządzenie jest odłączone. Wybierz inne.'))
  } else if (choice.reason === 'ambiguous') {
    audioDevice.append(placeholderDeviceOption('Jest kilka takich urządzeń. Wybierz jedno.'))
  }
  for (const device of audioDevices) {
    const label = device.is_default ? `${device.name} (domyślne)` : device.name
    audioDevice.append(selectOption(device.id, label))
  }
  audioDevice.value = choice.deviceId ?? ''
}

function stopStatusPoll() {
  if (statusPollTimer !== null) clearTimeout(statusPollTimer)
  statusPollTimer = null
}

/** Unieważnia odpowiedzi odpytywania sprzed akcji użytkownika (starsza nie nadpisze nowszej). */
function invalidateStatusPoll() {
  statusPollSeq += 1
  stopStatusPoll()
}

function scheduleStatusPoll(delay) {
  stopStatusPoll()
  if (!invoke) return
  statusPollTimer = setTimeout(pollBroadcastStatus, delay)
}

async function pollBroadcastStatus() {
  statusPollTimer = null
  if (!invoke) return
  if (statusPollInFlight) {
    // Poprzednia odpowiedź jeszcze idzie: bez drugiej prośby, wracamy później.
    scheduleStatusPoll(BROADCAST_POLL_MS)
    return
  }
  statusPollInFlight = true
  // Numer akcji użytkownika: odpowiedź starsza niż kliknięcie jest odrzucana.
  const seq = statusPollSeq
  try {
    const result = await invoke('get_status')
    if (seq !== statusPollSeq) return
    scheduleStatusPoll(applyStatus(result).nextPollMs)
  } catch {
    scheduleStatusPoll(BROADCAST_POLL_MS)
  } finally {
    statusPollInFlight = false
  }
}

/** Pokazuje status i planuje następne odpytanie według jego stanu (łączenie: krótko). */
function applyStatusAndPoll(broadcast) {
  invalidateStatusPoll()
  const view = applyStatus(broadcast)
  scheduleStatusPoll(view.nextPollMs)
  return view
}

async function loadBroadcastStatus() {
  if (!invoke) return
  try {
    applyStatusAndPoll(await invoke('get_status'))
  } catch (error) {
    showError(String(error))
  }
}

/** Tryb transmisji przekazywany do analizy testu mikrofonu. */
function audioTestMode() {
  const translation = currentTranslation()
  if (translation === 'machine_local') return 'machine_local'
  if (translation === 'voice') return 'voice'
  const preset = onlineValues().preset
  // Trzy modele mają filtr szumu i cięcie z trybu lokalnego (ADR-0164).
  if (preset === 'openrouter') return 'machine_local'
  if (preset === 'openrouter_speech') return 'openrouter_speech'
  if (preset === 'speech_to_speech') return 'voice'
  return 'machine_online'
}

/** Zwalnia nagranie testowe z pamięci przeglądarki (przed startem mszy albo kolejnym testem). */
function clearAudioTestPlayback() {
  audioTestPlaybackSeq += 1
  if (audioTestPlayback) {
    audioTestPlayback.pause?.()
    audioTestPlayback = null
  }
  if (audioTestObjectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(audioTestObjectUrl)
  }
  audioTestObjectUrl = null
}

function renderAudioTestTimeline(spans, durationS) {
  if (!audioTestTimeline) return
  const total = Number.isFinite(durationS) && durationS > 0 ? durationS : 10
  const hasSpans = Array.isArray(spans)
  audioTestTimeline.hidden = !hasSpans
  if (!hasSpans || typeof document.createElement !== 'function') return
  const nodes = []
  const silenceZone = document.createElement('div')
  silenceZone.className = 'audio-test-silence-zone'
  silenceZone.setAttribute('aria-hidden', 'true')
  nodes.push(silenceZone)
  for (const span of spans) {
    const bar = document.createElement('span')
    bar.className = 'audio-test-span'
    const startPct = Math.max(0, Math.min(100, (span.start_s / total) * 100))
    const widthPct = Math.max(1, Math.min(100 - startPct, ((span.end_s - span.start_s) / total) * 100))
    bar.style.left = `${startPct}%`
    bar.style.width = `${widthPct}%`
    nodes.push(bar)
  }
  audioTestTimeline.replaceChildren(...nodes)
}

function applyAudioTest(result) {
  const ratio = Number.isFinite(result.level_ratio) ? result.level_ratio : 0
  const percent = Math.round(Math.min(1, Math.max(0, ratio)) * 100)
  audioTestFill.style.width = `${percent}%`
  audioTestMeter.setAttribute('aria-valuenow', String(percent))

  audioTestStart.disabled = result.active
  audioTestStop.disabled = !result.active

  const phase = result.phase ?? (result.complete ? 'done' : result.active ? 'speech' : 'idle')
  if (audioTestStep) {
    if (result.active && phase === 'silence') {
      audioTestStep.hidden = false
      audioTestStep.textContent = 'Krok 1 z 2: zachowaj ciszę przez 3 s (pomiar tła pomieszczenia).'
    } else if (result.active && phase === 'speech') {
      audioTestStep.hidden = false
      audioTestStep.textContent = 'Krok 2 z 2: mów normalnie z miejsca księdza przez 7 s.'
    } else if (result.active && phase === 'analyzing') {
      audioTestStep.hidden = false
      audioTestStep.textContent = 'Analizowanie nagrania na tym samym torze co transmisja…'
    } else {
      audioTestStep.hidden = true
      audioTestStep.textContent = ''
    }
  }

  if (result.error) {
    audioTestStatus.textContent = result.error
  } else if (result.active && phase === 'analyzing') {
    audioTestStatus.textContent = 'Analizowanie…'
  } else if (result.active) {
    const dbfs = result.rms_dbfs == null ? 'cisza' : `${result.rms_dbfs.toFixed(1)} dBFS`
    audioTestStatus.textContent = `Nagrywanie… ${Math.round(result.elapsed_s)}/${Math.round(result.duration_s)} s · ${dbfs}`
  } else if (result.complete) {
    audioTestStatus.textContent = result.verdict_title
      ? `Wynik: ${result.verdict_title}.`
      : 'Test zakończony.'
  } else {
    audioTestStatus.textContent = 'Test nieuruchomiony.'
  }

  if (audioTestResult) {
    const showResult = Boolean(result.complete && !result.error)
    audioTestResult.hidden = !showResult
    if (showResult) {
      if (audioTestVerdictTitle) audioTestVerdictTitle.textContent = result.verdict_title ?? 'Test zakończony'
      if (audioTestVerdictAdvice) audioTestVerdictAdvice.textContent = result.verdict_advice ?? ''
      if (audioTestVerdictNote) {
        audioTestVerdictNote.hidden = !result.verdict_note
        audioTestVerdictNote.textContent = result.verdict_note ?? ''
      }
      if (playAudioRaw) playAudioRaw.disabled = !result.has_raw_audio
      if (playAudioFiltered) {
        playAudioFiltered.hidden = !result.has_filtered_audio
        playAudioFiltered.disabled = !result.has_filtered_audio
      }
      renderAudioTestTimeline(result.spans ?? [], result.duration_s)
    } else {
      clearAudioTestPlayback()
      if (playAudioRaw) playAudioRaw.disabled = true
      if (playAudioFiltered) {
        playAudioFiltered.hidden = true
        playAudioFiltered.disabled = true
      }
      if (audioTestTimeline) audioTestTimeline.hidden = true
    }
  }

  if (!result.active) stopAudioTestPolling()
}

async function playAudioTest(filtered) {
  if (!invoke) return
  clearAudioTestPlayback()
  const seq = audioTestPlaybackSeq
  try {
    const bytes = await invoke('get_audio_test_audio', { filtered })
    if (seq !== audioTestPlaybackSeq) return
    const blob = new Blob([new Uint8Array(bytes)], { type: 'audio/wav' })
    const url = URL.createObjectURL(blob)
    audioTestObjectUrl = url
    const playerAudio = new Audio(url)
    audioTestPlayback = playerAudio
    const cleanup = () => {
      if (audioTestObjectUrl === url) clearAudioTestPlayback()
    }
    playerAudio.addEventListener('ended', cleanup)
    playerAudio.addEventListener('error', cleanup)
    await playerAudio.play()
  } catch (error) {
    if (seq !== audioTestPlaybackSeq) return
    clearAudioTestPlayback()
    audioTestStatus.textContent = String(error)
  }
}

function stopAudioTestPolling() {
  if (audioTestTimer === null) return
  clearInterval(audioTestTimer)
  audioTestTimer = null
}

function startAudioTestPolling() {
  stopAudioTestPolling()
  audioTestTimer = setInterval(async () => {
    if (!invoke) return stopAudioTestPolling()
    try {
      applyAudioTest(await invoke('get_audio_test_status'))
    } catch {
      stopAudioTestPolling()
    }
  }, AUDIO_TEST_POLL_MS)
}

function secretRow(key) {
  return onlineKeysSection.querySelector(`[data-key="${key}"]`)
}

async function refreshSecretStatuses() {
  if (!invoke) return
  try {
    const info = await invoke('get_secret_store_info')
    keyringWarning.hidden = info.keyring_available
  } catch {
    keyringWarning.hidden = false
  }
  for (const key of SECRET_KEYS) {
    const row = secretRow(key)
    if (!row) continue
    const statusEl = row.querySelector('[data-secret-status]')
    try {
      statusEl.textContent = (await invoke('has_secret', { key })) ? 'Klucz zapisany' : 'Nie zapisano'
    } catch {
      statusEl.textContent = 'Nie zapisano'
    }
  }
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB'
  const mb = bytes / (1024 * 1024)
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`
}

function formatGb(bytes) {
  const gb = Math.max(0, Number(bytes) || 0) / (1024 * 1024 * 1024)
  return `${gb.toFixed(1).replace('.', ',')} GB`
}

async function refreshGpuStatus() {
  if (!invoke) return
  try {
    const gpu = await invoke('check_gpu_status')
    gpuStatus.textContent = gpu.summary
  } catch {
    gpuStatus.textContent = 'Nie udało się sprawdzić karty graficznej.'
  }
}

function applyModels(modelsState) {
  modelsList.replaceChildren()
  for (const model of modelsState.models) {
    const item = document.createElement('li')
    item.className = 'model-item'
    const name = document.createElement('span')
    name.className = 'model-name'
    name.textContent = model.file
    const size = document.createElement('span')
    size.className = 'hint'
    size.textContent = model.downloaded
      ? `${formatBytes(model.disk_bytes)} · pobrany`
      : `${formatBytes(model.disk_bytes)} z ${formatBytes(model.expected_bytes)}`
    item.append(name, size)
    modelsList.append(item)
  }
  const missing = Math.max(0, modelsState.total_expected_bytes - modelsState.total_disk_bytes)
  modelsTotal.textContent = `Łącznie ${formatBytes(modelsState.total_disk_bytes)} z ${formatBytes(modelsState.total_expected_bytes)}. Do pobrania: ${formatGb(missing)}.`
  downloadModels.disabled = modelsState.downloading
  downloadAllModels.disabled = modelsState.downloading
  cancelModels.disabled = !modelsState.downloading
}

async function refreshLocalModels() {
  if (!invoke) return
  try {
    const state = await invoke('list_local_models')
    applyModels(state)
    if (downloadStarted && !state.downloading) {
      downloadStarted = false
      await autoComputerCheck(state.models)
    }
  } catch {
    modelsTotal.textContent = 'Nie udało się odczytać listy modeli.'
  }
}

function applyComputerCheck(check) {
  const { running } = check.progress
  const view = describeComputerCheck(check)
  startCheck.disabled = running
  stopCheck.disabled = !running
  // Ten sam tekst nie jest ogłaszany ponownie przez czytnik ekranu.
  if (checkStatus.textContent !== view.text) checkStatus.textContent = view.text
  checkAdvice.textContent = view.advice
  checkAdvice.hidden = !view.advice
  if (checkTimer !== null) clearTimeout(checkTimer)
  checkTimer = running ? setTimeout(refreshComputerCheck, CHECK_POLL_MS) : null
}

async function refreshComputerCheck() {
  if (!invoke) return
  try {
    applyComputerCheck(await invoke('get_computer_check'))
  } catch {
    checkStatus.textContent = 'Nie udało się odczytać wyniku próby komputera.'
  }
}

async function startComputerCheck() {
  if (!invoke) return
  startCheck.disabled = true
  try {
    await invoke('start_computer_check', { startedAt: sessionName() })
    await refreshComputerCheck()
  } catch (error) {
    checkStatus.textContent = String(error)
    startCheck.disabled = false
  }
}

/** Pierwsza próba po pobraniu modeli; także wtedy, gdy nowe modele unieważniły wynik. */
async function autoComputerCheck(models) {
  const check = await invoke('get_computer_check')
  const broadcasting = isBroadcastActive({ state: broadcastState.dataset.state })
  if (shouldAutoCheck({ models, check, translation: currentTranslation(), broadcasting })) {
    await startComputerCheck()
  }
}

/** Wynik próby do pokazania przy starcie; jego brak nie może zatrzymać transmisji. */
async function computerCheckNote() {
  try {
    return startNote(await invoke('get_computer_check'))
  } catch {
    return ''
  }
}

startCheck.addEventListener('click', startComputerCheck)
stopCheck.addEventListener('click', async () => {
  if (!invoke) return
  stopCheck.disabled = true
  try {
    await invoke('cancel_computer_check')
  } catch (error) {
    checkStatus.textContent = String(error)
  }
})

function scheduleModelsRefresh() {
  if (modelsRefreshTimer !== null) clearTimeout(modelsRefreshTimer)
  modelsRefreshTimer = setTimeout(() => {
    modelsRefreshTimer = null
    refreshLocalModels()
  }, 300)
}

function applyModelProgress(progress) {
  const percent = Math.min(100, Math.max(0, progress.percent ?? 0))
  modelsProgressFill.style.width = `${percent}%`
  modelsProgress.setAttribute('aria-valuenow', String(Math.round(percent)))

  if (progress.error) {
    modelsProgressText.textContent = `${progress.key}: ${progress.error}`
  } else if (progress.done) {
    modelsProgressText.textContent = `${progress.key}: pobrano`
  } else {
    modelsProgressText.textContent = `${progress.key}: ${percent}% (${formatBytes(progress.downloaded)} z ${formatBytes(progress.total)})`
  }

  if (!progress.done) {
    downloadModels.disabled = true
    downloadAllModels.disabled = true
    cancelModels.disabled = false
    return
  }
  scheduleModelsRefresh()
}

// Aktualizacje (ADR-0118): sprawdzanie w tle i instalacja tylko po potwierdzeniu.
// Release notes z manifestu są niezaufane: wyłącznie textContent, nigdy innerHTML.
function syncUpdateControls() {
  const install = installUpdateState(
    { state: broadcastState.dataset.state },
    // Zmiana trybu na chwilę zatrzymuje transmisję, ale zaraz ją wznowi: instalacja czeka.
    { switching: distributionSwitchTo !== null },
  )
  checkUpdates.disabled = updateInstalling || updateCheckDisabled
  installUpdate.disabled = updateInstalling || install.blocked
  installUpdate.title = install.title
  if (updateInstalling) installUpdate.title = 'Instalacja aktualizacji trwa.'
  // Okno instalacji mogło być otwarte, gdy transmisja się zaczęła: potwierdzenie też czeka.
  const dialogBlocked = updateInstalling || install.blocked
  // Wyłączany przycisk z fokusem oddałby go stronie: klawiatura przechodzi na „Anuluj”.
  if (dialogBlocked && document.activeElement === updateDialogInstall) updateDialogCancel.focus()
  updateDialogInstall.disabled = dialogBlocked
  updateDialogText.textContent = dialogBlocked
    ? updateInstalling
      ? 'Instalacja aktualizacji trwa.'
      : install.title
    : availableUpdate
      ? `Zainstalować wersję ${availableUpdate.version}? Aplikacja uruchomi się ponownie.`
      : ''
}

function renderUpdateCheck(result) {
  updateCheckDisabled = result.state === 'disabled'
  availableUpdate = result.state === 'available' ? result : null
  installUpdate.hidden = !availableUpdate
  updateNotes.hidden = true
  updateNotes.textContent = ''
  if (availableUpdate) {
    updateStatus.textContent = `Dostępna jest wersja ${result.version}.`
    installUpdate.textContent = `Zainstaluj wersję ${result.version}`
    if (result.notes) {
      updateNotes.textContent = result.notes
      updateNotes.hidden = false
    }
    syncUpdateControls()
    return
  }
  if (result.state === 'manual') {
    updateStatus.textContent = 'Ta instalacja aktualizuje się ręcznie. Pobierz nową wersję ze strony wydań.'
  } else if (result.state === 'none') {
    // Plugin zgłasza tak też błąd serwera (np. 5xx), więc nie twierdzimy, że wersja jest najnowsza.
    updateStatus.textContent = 'Nie znaleziono nowszej wersji.'
  } else {
    updateStatus.textContent = 'Aktualizacje są niedostępne w tej wersji aplikacji.'
  }
  syncUpdateControls()
}

async function checkForUpdate({ silent = false } = {}) {
  if (!invoke || updateInstalling) return
  if (!silent) {
    checkUpdates.disabled = true
    updateStatus.textContent = 'Sprawdzanie aktualizacji…'
  }
  try {
    renderUpdateCheck(await invoke('check_for_update'))
  } catch (error) {
    // Ciche sprawdzenie przy starcie nie pokazuje błędu; użytkownik może spróbować ręcznie.
    if (silent) return
    updateStatus.textContent = String(error)
  } finally {
    syncUpdateControls()
  }
}

checkUpdates.addEventListener('click', () => checkForUpdate())

function openInstallDialog() {
  if (!invoke || !availableUpdate || updateInstalling) return
  syncUpdateControls()
  updateDialog.showModal()
}

// Postęp pobierania z Rusta (zdarzenie broadcast://update-progress): procent albo MB bez rozmiaru.
function applyUpdateProgress(progress) {
  if (!updateInstalling) return
  const downloaded = Number(progress.downloaded) || 0
  const total = Number(progress.total) || 0
  updateStatus.textContent =
    total > 0
      ? `Pobieranie aktualizacji: ${Math.min(100, Math.round((downloaded / total) * 100))}%`
      : `Pobieranie aktualizacji: ${formatBytes(downloaded)}`
}

async function runInstall() {
  if (!invoke || updateInstalling) return
  updateInstalling = true
  syncUpdateControls()
  updateStatus.textContent = 'Pobieranie i instalacja aktualizacji…'
  try {
    await invoke('install_update')
    updateStatus.textContent = 'Aktualizacja zainstalowana. Uruchamianie nowej wersji…'
  } catch (error) {
    updateStatus.textContent = String(error)
  } finally {
    updateInstalling = false
    syncUpdateControls()
    // Przycisk z fokusem był wyłączony w czasie instalacji; po błędzie klawiatura wraca na niego.
    installUpdate.focus()
  }
}

installUpdate.addEventListener('click', openInstallDialog)

updateDialogInstall.addEventListener('click', () => {
  updateDialog.close()
  runInstall()
})

updateDialogCancel.addEventListener('click', () => updateDialog.close())

// Escape zamyka okno natywnie; fokus wraca do przycisku instalacji.
updateDialog.addEventListener('close', () => {
  if (!updateInstalling) installUpdate.focus()
})

// Okno zamiast natywnego potwierdzenia (webview macOS go nie obsługuje). Zgodę daje tylko jego główny przycisk;
// Escape, „Anuluj” i każde inne zamknięcie to false. returnValue zerujemy przed otwarciem,
// bo przeglądarka zostawia wartość z poprzedniego zamknięcia.
function askConfirmation({ title, text, confirm }) {
  return new Promise((resolve) => {
    resolveDistributionChoice = resolve
    distributionDialogTitle.textContent = title
    distributionDialogText.textContent = text
    distributionDialogConfirm.textContent = confirm
    distributionDialog.returnValue = ''
    try {
      distributionDialog.showModal()
    } catch {
      // Webview bez obsługi okna (stary macOS): bez pytania nie ma zmiany ani płatnego startu.
      resolveDistributionChoice = null
      showError('Nie udało się otworzyć okna potwierdzenia. Tryb bez zmian.')
      resolve(false)
    }
  })
}

const askDistributionSwitch = (pause) =>
  askConfirmation({
    title: 'Zmienić tryb w trakcie transmisji?',
    text: `Zmiana trybu zatrzyma transmisję na ${pause} i uruchomi ją ponownie. ${startsPaidMode() ? `${presetCost(onlineValues().preset)} ` : ''}Kontynuować?`,
    confirm: 'Zmień tryb',
  })

const askPresetCost = () =>
  askConfirmation({
    title: 'Uruchomić płatne tłumaczenie?',
    text: presetCost(onlineValues().preset),
    confirm: 'Uruchom',
  })

distributionDialogConfirm.addEventListener('click', () => distributionDialog.close('confirm'))
distributionDialogCancel.addEventListener('click', () => distributionDialog.close('cancel'))
distributionDialog.addEventListener('close', () => {
  const resolve = resolveDistributionChoice
  resolveDistributionChoice = null
  resolve?.(distributionDialog.returnValue === 'confirm')
})

function distributionInput(mode) {
  return form.querySelector(`input[name="distribution"][value="${mode}"]`)
}

/**
 * Po nieudanej zmianie trybu radio wraca do trybu naprawdę zapisanego na dysku,
 * żeby okno i ustawienia mówiły to samo. Działającą transmisję zostawia statusowi.
 */
function restoreSavedDistribution() {
  if (isBroadcastActive({ state: broadcastState.dataset.state })) return
  const input = distributionInput(savedDistribution)
  if (input) input.checked = true
  previousDistribution = savedDistribution
}

/** Zmiana trybu w transmisji: okno, potem to samo co dotąd (sprawdzenie, zatrzymanie, zmiana, zapis, start). */
async function switchDistributionLive(next) {
  distributionSwitchTo = next
  toggleBroadcast.disabled = true
  syncUpdateControls()
  try {
    // Zatrzymanie transmisji zatrzymuje też silniki lokalne; ich ponowny start trwa dłużej.
    const pause = currentTranslation() === 'machine_local' ? 'kilkanaście sekund' : '1–2 s'
    if (!(await askDistributionSwitch(pause))) {
      // Anulowanie (Escape, „Anuluj” albo inne zamknięcie): wraca tryb aktywny, nic nie jest wywoływane.
      const active = distributionInput(previousDistribution)
      if (active) active.checked = true
      active?.focus()
      return
    }
    // Fokus od razu: zmiana z silnikami lokalnymi trwa, a operator może przejść do innego pola.
    const chosen = distributionInput(next)
    chosen?.focus()
    try {
      // Unieważnij trwające odpytanie: jego stara odpowiedź nie nadpisze stanu po zmianie.
      invalidateStatusPoll()
      // Odpytanie mogło w międzyczasie przestawić radio na tryb aktywny: wybór operatora wraca.
      if (chosen) chosen.checked = true
      // Okno mogło być otwarte długo: transmisja mogła się w tym czasie zakończyć.
      const current = await invoke('get_status')
      if (!isBroadcastActive(current)) {
        // Nic nie startujemy, zapisujemy tylko wybór (jak poza transmisją).
        applyStatusAndPoll({ ...current, mode: next })
        await saveSettings()
        return
      }
      // Najpierw to, co sprawdza start i zapis: odrzucenie zostawia transmisję bez zmian.
      const settings = formSettings()
      await invoke('validate_settings', { settings })
      await invoke('check_start', { settings, mode: next })
      // stop_broadcast ustawia stan Stopped przed powrotem; zamknięcie w tle czeka sam start_broadcast.
      player.pause()
      applyStatusAndPoll(await invoke('stop_broadcast'))
      applyStatusAndPoll(await invoke('switch_distribution', { mode: next }))
      await saveSettings()
      const started = await startBroadcast(next)
      if (started) {
        applyStatusAndPoll(started)
        await refreshPreview()
      } else {
        // Start się nie uruchomił (np. zapis odrzucony po zatrzymaniu): stan z kontrolera.
        await loadBroadcastStatus()
        restoreSavedDistribution()
      }
    } catch (error) {
      showError(String(error))
      // Nieudana zmiana wraca do trybu, który naprawdę działa: działająca transmisja ma go
      // w statusie, a zatrzymana w zapisanych ustawieniach. Odczyt stanu może się nie udać
      // (brak odpowiedzi): błąd wraca do wołającego, a finally i tak zwalnia przycisk.
      applyStatusAndPoll(await invoke('get_status'))
      restoreSavedDistribution()
    }
    const active = distributionInput(currentDistribution())
    if (active !== chosen && document.activeElement === chosen) active?.focus()
  } finally {
    distributionSwitchTo = null
    if (
      !isBroadcastActive({ state: broadcastState.dataset.state }) &&
      currentTranslation() !== 'machine_local'
    ) {
      stopLocalEngines()
    }
    toggleBroadcast.disabled = false
    // Przyciski instalacji zależą też od trwającej zmiany trybu: po jej końcu wracają do stanu transmisji.
    syncUpdateControls()
  }
}

form.addEventListener('change', async (event) => {
  if (!invoke || !event.target.name) return

  if (event.target.name === 'distribution' && distributionSwitchTo !== null) {
    // Zmiana już trwa (okno albo sekwencja): druga nie startuje, a wybór wraca do pierwszego.
    const pending = distributionInput(distributionSwitchTo)
    if (pending) pending.checked = true
    return
  }

  if (event.target.name === 'distribution' && isBroadcastActive({ state: broadcastState.dataset.state })) {
    await switchDistributionLive(currentDistribution())
    return
  }

  if (event.target.name === 'translation') {
    syncPreviewMode(event.target.value)
    syncTranslationSections({ toggleEngines: true })
  }
  if (
    event.target.name.startsWith('online_') ||
    event.target.name === 'workers_ai_account_id' ||
    event.target.name === 'target_lang'
  ) {
    syncOnlineSections()
  }
  if (event.target.name === 'audio_source') {
    // Zmiana źródła unieważnia trwający wybór z listy.
    const seq = ++audioSwitchSeq
    // Spóźniona odpowiedź programu nie może nadpisać na dysku nowego źródła.
    await audioSwitchQueue
    // Nowszy wybór źródła albo urządzenia zapisuje się sam.
    if (seq !== audioSwitchSeq) return
  }
  if (event.target.name === 'input_channel') {
    // Od razu: późniejszy wybór urządzenia ma skasować ten kanał, a nie odwrotnie.
    pickedChannel = Number(event.target.value) || null
    // Trwająca zmiana urządzenia zapisuje na dysku kanał automatyczny: ten zapis idzie po niej.
    await audioSwitchQueue
  }
  previousDistribution = currentDistribution()
  const accepted = await saveSettings()
  if (event.target.name === 'audio_source' || event.target.name === 'input_channel') {
    // Odrzucone źródło dźwięku zostawiłoby radio na wartości, której program nie przyjął,
    // a każdy następny zapis powtarzałby ten sam błąd.
    if (accepted) renderAudioDevices()
    else restoreAudioChoice()
  }
  if (event.target.name === 'distribution' || event.target.name === 'app_url') await refreshPairing()
  if (event.target.name === 'integrated_gpu' && accepted) {
    // Działające silniki mają stary podział. W trakcie transmisji program ich nie zatrzyma.
    await stopLocalEngines()
    await startLocalEngines()
    await refreshGpuStatus()
    await refreshComputerCheck()
  }
})

/** Po odmowie programu albo nieudanym zapisie okno pokazuje dźwięk naprawdę zapisany na dysku. */
function restoreAudioChoice() {
  pickedDeviceId = undefined
  pickedChannel = undefined
  const { audioSource } = audioChoice(currentSettings, audioDevices)
  const input = form.querySelector(`input[name="audio_source"][value="${audioSource}"]`)
  if (input) input.checked = true
  // Dopiero po przywróceniu wyboru: inaczej odmowa zatrzymałaby nadawane nagranie.
  renderAudioDevices()
}

// Zmiany urządzenia biegną jedna po drugiej, a odpowiedź starszej zmiany nie nadpisuje nowszej:
// okno zawsze pokazuje wynik ostatniego wyboru.
let audioSwitchSeq = 0
let audioSwitchQueue = Promise.resolve()

async function switchAudioDevice(deviceId, seq) {
  if (seq !== audioSwitchSeq) return
  try {
    const settings = await invoke('switch_audio_device', { deviceId })
    // Zapisane ustawienia są prawdą także dla starszej odpowiedzi: użyje ich kolejna zmiana.
    currentSettings = settings
    if (seq !== audioSwitchSeq) return
    // Zapis mógł zostać odrzucony: wtedy okno pokazuje to, co jest na dysku.
    // Późniejsza odmowa nie może cofnąć wyboru, którego użytkownik już dokonał.
    if (await saveSettings()) {
      // Przyjęty wybór zdejmuje zastępstwo z listy.
      if (seq === audioSwitchSeq) renderAudioDevices()
    } else if (seq === audioSwitchSeq) {
      restoreAudioChoice()
    }
  } catch (error) {
    if (seq !== audioSwitchSeq) return
    showError(String(error))
    restoreAudioChoice()
  }
}

audioDevice.addEventListener('change', () => {
  if (!invoke) return
  const device = audioDevices.find((item) => item.id === audioDevice.value)
  if (!device) return
  pickedDeviceId = device.id
  // Numer kanału dotyczył poprzedniego urządzenia.
  pickedChannel = null
  const seq = ++audioSwitchSeq
  // Zmiany biegną jedna po drugiej; switchAudioDevice sam obsługuje błąd, więc łańcuch nie pęka.
  audioSwitchQueue = audioSwitchQueue.then(() => switchAudioDevice(device.id, seq))
  return audioSwitchQueue
})

refreshAudioDevices.addEventListener('click', () => refreshAudioDeviceList())

audioTestStart.addEventListener('click', async () => {
  if (!invoke) return
  const shownDeviceId = audioDevice.value || audioChoice(currentSettings, audioDevices).deviceId
  const refusal = shownDeviceId ? null : audioStartRefusal(currentSettings, audioDevices)
  if (refusal) {
    // Ten sam wybór nie wystartuje transmisji: test nie udaje innego urządzenia.
    audioTestStatus.textContent = refusal
    return
  }
  audioTestStart.disabled = true
  clearAudioTestPlayback()
  try {
    const result = await invoke('start_audio_test', {
      deviceId: shownDeviceId,
      mode: audioTestMode(),
    })
    applyAudioTest(result)
    if (result.active) startAudioTestPolling()
  } catch (error) {
    audioTestStatus.textContent = String(error)
    audioTestStart.disabled = false
  }
})

audioTestStop.addEventListener('click', async () => {
  if (!invoke) return
  stopAudioTestPolling()
  clearAudioTestPlayback()
  try {
    applyAudioTest(await invoke('stop_audio_test'))
  } catch (error) {
    audioTestStatus.textContent = String(error)
  }
})

playAudioRaw?.addEventListener('click', () => playAudioTest(false))
playAudioFiltered?.addEventListener('click', () => playAudioTest(true))

onlineKeysSection.addEventListener('click', async (event) => {
  if (!invoke) return
  const button = event.target.closest('button')
  const row = button?.closest('[data-key]')
  if (!button || !row) return
  const key = row.dataset.key
  const input = row.querySelector('input[type="password"]')
  const statusEl = row.querySelector('[data-secret-status]')

  if (button.hasAttribute('data-save-secret')) {
    const value = input.value.trim()
    if (!value) {
      statusEl.textContent = 'Wpisz klucz.'
      return
    }
    try {
      await invoke('set_secret', { key, value })
      input.value = ''
      statusEl.textContent = 'Klucz zapisany'
    } catch {
      statusEl.textContent = 'Nie udało się zapisać.'
    }
    return
  }

  if (button.hasAttribute('data-clear-secret')) {
    try {
      await invoke('clear_secret', { key })
      statusEl.textContent = 'Nie zapisano'
    } catch {
      statusEl.textContent = 'Nie udało się usunąć.'
    }
  }
})

async function startModelDownload(all) {
  if (!invoke) return
  downloadModels.disabled = true
  downloadAllModels.disabled = true
  cancelModels.disabled = false
  modelsProgressText.textContent = 'Pobieranie modeli…'
  try {
    await invoke('download_local_models', { mirrorUrl: null, all })
    downloadStarted = true
    await refreshLocalModels()
  } catch (error) {
    modelsProgressText.textContent = String(error)
    downloadModels.disabled = false
    downloadAllModels.disabled = false
    cancelModels.disabled = true
  }
}

downloadModels.addEventListener('click', () => startModelDownload(false))
downloadAllModels.addEventListener('click', () => startModelDownload(true))

cancelModels.addEventListener('click', async () => {
  if (!invoke) return
  cancelModels.disabled = true
  try {
    await invoke('cancel_model_download')
    modelsProgressText.textContent = 'Anulowano pobieranie.'
    scheduleModelsRefresh()
  } catch {
    modelsProgressText.textContent = 'Nie udało się anulować.'
  }
})

saveToken.addEventListener('click', async () => {
  if (!invoke) return
  const value = serverToken.value.trim()
  if (!value) {
    tokenStatus.textContent = 'Wpisz token.'
    return
  }
  try {
    await invoke('set_secret', { key: TOKEN_KEY, value })
    serverToken.value = ''
    tokenStatus.textContent = 'Token zapisany'
  } catch {
    tokenStatus.textContent = 'Nie udało się zapisać tokenu.'
  }
})

clearToken.addEventListener('click', async () => {
  if (!invoke) return
  try {
    await invoke('clear_secret', { key: TOKEN_KEY })
    tokenStatus.textContent = 'Brak tokenu'
  } catch {
    tokenStatus.textContent = 'Nie udało się usunąć tokenu.'
  }
})

toggleBroadcast.addEventListener('click', async () => {
  if (!invoke) return
  // Zmiana trybu w toku (okno albo sekwencja): Start/Stop nie wchodzi między jej kroki.
  if (distributionSwitchTo !== null) return
  // Przycisk w „Łączeniu…” anuluje start (stop_broadcast), w pozostałych stanach startuje.
  const action = toggleBroadcast.dataset.action === 'stop' ? 'stop' : 'start'
  if (action === 'start' && usesPlayer()) {
    if (!player.hasMedia()) {
      showError('Najpierw wybierz plik albo pobierz dźwięk z linku.')
      return
    }
    player.pause()
    try {
      await player.connect()
    } catch (error) {
      showError(`Nie udało się przygotować odtwarzacza: ${error}`)
      return
    }
  }
  if (action === 'start' && startsPaidMode() && !(await askPresetCost())) return
  if (action === 'start' && usesPlayer()) {
    recordingSeq += 1
    if (loadLink.disabled) playerStatus.textContent = `Gotowe: ${playerLabel}. Link pominięty.`
  }
  invalidateStatusPoll()
  // Numer akcji: późna odpowiedź startu sprzed Anuluj (albo drugiego startu) jest odrzucana.
  const seq = statusPollSeq
  toggleBroadcast.disabled = true
  broadcastError = '' // stary błąd nie może wisieć przy działającej transmisji
  setStatus('')
  try {
    if (action === 'start') await refreshDefaultDevice()
    const result =
      action === 'stop' ? await invoke('stop_broadcast') : await startBroadcast(currentDistribution())
    if (seq !== statusPollSeq) return
    if (!result) {
      await loadBroadcastStatus()
      return
    }
    seenBroadcastError = '' // wynik należy do nowej próby, więc ten sam błąd jest nowy
    applyStatusAndPoll(result)
    await refreshPreview()
  } catch (error) {
    if (seq !== statusPollSeq) return
    showError(String(error))
    // Ten sam powód co poprzednio ma zostać także po udanym zapisie ustawień.
    if (String(error) === seenBroadcastError) seenBroadcastError = ''
    await loadBroadcastStatus()
  } finally {
    // Zmiana trybu mogła przejąć przycisk w trakcie: nie włączaj go przed jej końcem.
    toggleBroadcast.disabled = distributionSwitchTo !== null
  }
})

toggleTranslationPause.addEventListener('click', () => setTranslationPaused(!translationPaused))

// Skrót P działa tylko poza polami tekstowymi, bez Ctrl/Cmd/Alt (Ctrl+P = drukuj),
// przy zamkniętych oknach dialogowych i gdy przełącznik jest widoczny.
document.addEventListener('keydown', (event) => {
  if (event.repeat || event.key.toLowerCase() !== 'p' || isTextField(event.target)) return
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (document.querySelector('dialog[open]')) return
  if (translationPauseBox.hidden) return
  event.preventDefault()
  setTranslationPaused(!translationPaused)
})

errorToastClose.addEventListener('click', closeErrors)

copyTunnel.addEventListener('click', async () => {
  if (!tunnelUrl.value) return
  try {
    await navigator.clipboard.writeText(tunnelUrl.value)
    setStatus('Skopiowano adres tunelu.')
  } catch {
    showError('Nie udało się skopiować adresu.')
  }
})

// Motyw jak w aplikacji webowej: start i zapis wyboru w theme.js.
function syncThemeButton() {
  toggleTheme.setAttribute('aria-pressed', String(document.documentElement.dataset.theme === 'dark'))
}

toggleTheme.addEventListener('click', () => {
  window.toggleBroadcasterTheme()
  syncThemeButton()
})

syncThemeButton()
renderTranslationPause()
syncOnlineSections()

enlargePairing.addEventListener('click', () => {
  if (pairingUrl.value) pairingDialog.showModal()
})

copyPairing.addEventListener('click', async () => {
  if (!pairingUrl.value) return
  try {
    await navigator.clipboard.writeText(pairingUrl.value)
    setStatus('Skopiowano link parowania.')
  } catch {
    showError('Nie udało się skopiować linku.')
  }
})

refreshPairingButton.addEventListener('click', () => refreshPairing())

/** Czy dźwięk ma iść z odtwarzacza w oknie. */
function usesPlayer() {
  return new FormData(form).get('audio_source') === 'file'
}

function syncAudioSource() {
  deviceSource.hidden = usesPlayer()
  fileSource.hidden = !usesPlayer()
  if (fileSource.hidden) player.pause()
}

playerFile.addEventListener('change', () => {
  const [file] = playerFile.files
  if (!file) return
  recordingSeq += 1
  playerLabel = file.name
  playerStatus.textContent = 'Wczytuję plik…'
  player.load(file)
})

loadLink.addEventListener('click', async () => {
  if (!invoke) return
  const seq = ++recordingSeq
  // Ten sam plik wybrany ponownie ma znów zadziałać.
  playerFile.value = ''
  loadLink.disabled = true
  playerStatus.textContent = 'Pobieram dźwięk… Godzinna msza może potrwać kilka minut.'
  try {
    const audio = await invoke('fetch_link', { url: playerLink.value.trim() })
    if (seq !== recordingSeq) return
    playerLabel = 'dźwięk z linku'
    player.load(new Blob([audio]))
  } catch (error) {
    if (seq === recordingSeq) playerStatus.textContent = String(error)
  } finally {
    loadLink.disabled = false
  }
})

/** Jeden fragment mowy na liście kroków. Teksty idą przez `textContent`, nigdy jako HTML. */
function stepItem(row) {
  const step = describeStep(row)
  const item = document.createElement('li')
  item.dataset.state = row.state
  for (const [name, text] of [
    ['step-label', step.label],
    ['step-heading', step.heading],
    ['step-source', step.source],
    ['step-translated', step.translated],
    ['step-details', step.details],
  ]) {
    if (!text) continue
    const line = document.createElement('p')
    line.className = name
    line.textContent = text
    item.append(line)
  }
  return item
}

let shownSteps = ''

async function refreshSteps() {
  if (!invoke) return
  try {
    const log = await invoke('get_session_log')
    // Zapis tego samego tekstu kasowałby zaznaczenie ścieżki do skopiowania.
    if (logFolder.textContent !== log.folder) logFolder.textContent = log.folder
    const error = log.error ? `Dziennik nie zapisuje się na dysku: ${log.error}` : ''
    if (logError.textContent !== error) logError.textContent = error
    const steps = JSON.stringify(log.steps)
    if (steps === shownSteps) return
    shownSteps = steps
    for (const [name, count] of Object.entries(countSteps(log.steps))) {
      document.querySelector(`#count-${name}`).textContent = String(count)
    }
    stepsEmpty.hidden = log.steps.length > 0
    stepsList.replaceChildren(...log.steps.toReversed().map(stepItem))
  } catch {
    // Podgląd jest informacyjny; błąd nie blokuje transmisji.
  }
}

// Pole leży poza formularzem, więc jego zmiana nie dociera do nasłuchu formularza.
saveAudio.addEventListener('change', saveSettings)
stepsBox.addEventListener('toggle', refreshSteps)
setInterval(() => {
  if (stepsBox.open) refreshSteps()
}, STEPS_POLL_MS)

/** Element z tekstem; opcjonalnie z klasą. */
function textElement(tag, text, className = '') {
  const element = document.createElement(tag)
  element.className = className
  element.textContent = text
  return element
}

let resourcesInFlight = false

/** Odświeża otwartą sekcję zasobów; wolny odczyt nie nakłada się na następny. */
async function refreshResources() {
  if (!invoke || !resourcesBox.open || resourcesInFlight) return
  resourcesInFlight = true
  try {
    const { chips, rows, note } = describeResources(await invoke('get_resources'), currentTranslation())
    resourcesChips.replaceChildren(
      ...chips.map(([name, value]) => {
        const chip = textElement('span', `${name} `, 'stat-chip')
        chip.append(textElement('strong', value))
        return chip
      }),
    )
    resourcesList.replaceChildren(
      ...rows.map(({ title, place, details }) => {
        const item = document.createElement('li')
        item.append(textElement('strong', title))
        if (place) item.append(textElement('p', place))
        item.append(textElement('p', details, 'hint'))
        return item
      }),
    )
    resourcesNote.textContent = note
  } catch (error) {
    resourcesNote.textContent = String(error)
  } finally {
    resourcesInFlight = false
  }
}

resourcesBox.addEventListener('toggle', refreshResources)
setInterval(refreshResources, RESOURCES_POLL_MS)

openLogFolder.addEventListener('click', async () => {
  if (!invoke) return
  try {
    await invoke('open_session_folder')
  } catch (error) {
    logError.textContent = String(error)
  }
})

if (invoke) {
  invoke('version')
    .then((value) => {
      version.textContent = value
      updaterVersion.textContent = value
    })
    .catch(() => {
      // Wersja z Rusta jest tylko informacją; brak nie blokuje ustawień.
    })
}

window.__TAURI__?.event
  ?.listen?.('broadcast://preview', (event) => applyPreview(event.payload))
  ?.catch?.(() => {})

window.__TAURI__?.event
  ?.listen?.('broadcast://model-progress', (event) => applyModelProgress(event.payload))
  ?.catch?.(() => {})

window.__TAURI__?.event
  ?.listen?.('broadcast://update-progress', (event) => applyUpdateProgress(event.payload))
  ?.catch?.(() => {})

async function init() {
  await Promise.all([loadSettings(), loadAudioDevices()])
  renderAudioDevices()
  refreshTokenStatus()
  loadBroadcastStatus()
  refreshPreview()
  checkForUpdate({ silent: true })
}

init()
