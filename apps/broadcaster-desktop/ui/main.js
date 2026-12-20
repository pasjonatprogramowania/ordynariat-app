const invoke = window.__TAURI__?.core?.invoke

const form = document.querySelector('#settings')
const status = document.querySelector('#status')
const version = document.querySelector('#version')
const audioDevice = document.querySelector('#audio-device')
const serverToken = document.querySelector('#server-token')
const saveToken = document.querySelector('#save-token')
const clearToken = document.querySelector('#clear-token')
const tokenStatus = document.querySelector('#token-status')
const broadcastState = document.querySelector('#broadcast-state')
const toggleBroadcast = document.querySelector('#toggle-broadcast')
const tunnelBox = document.querySelector('#tunnel-box')
const tunnelUrl = document.querySelector('#tunnel-url')
const copyTunnel = document.querySelector('#copy-tunnel')
const tunnelQr = document.querySelector('#tunnel-qr')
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
const statQueued = document.querySelector('#stat-queued')

const TOKEN_KEY = 'broadcaster_token'
const STATE_LABELS = {
  stopped: 'Zatrzymane',
  connecting: 'Łączenie…',
  live: 'Na żywo',
  error: 'Błąd',
}

let previousDistribution = 'server'

function setStatus(text) {
  status.textContent = text
}

function currentDistribution() {
  return form.querySelector('input[name="distribution"]:checked')?.value ?? 'server'
}

function renderQr(svg) {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  if (doc.documentElement.nodeName !== 'svg') return
  tunnelQr.replaceChildren(doc.documentElement)
}

function currentTranslation() {
  return form.querySelector('input[name="translation"]:checked')?.value ?? 'machine_online'
}

function syncPreviewMode(mode = currentTranslation()) {
  const voice = mode === 'voice'
  previewMachine.hidden = voice
  previewVoice.hidden = !voice
}

function applyPreview(preview) {
  if (!preview) return
  // Tryb z potoku wygrywa dla głosu; przy maszynie liczy się wybór użytkownika.
  syncPreviewMode(preview.mode === 'voice' ? 'voice' : currentTranslation())

  previewSource.textContent = preview.source_text || '—'
  previewTranslated.textContent = preview.translated_text || '—'
  previewLatency.textContent = `${preview.latency_ms} ms`

  const ratio = Number.isFinite(preview.level_ratio) ? preview.level_ratio : 0
  const percent = Math.round(Math.min(1, Math.max(0, ratio)) * 100)
  voiceMeterFill.style.width = `${percent}%`
  voiceMeter.setAttribute('aria-valuenow', String(percent))
  voiceLevelText.textContent = preview.rms_dbfs == null ? 'cisza' : `${preview.rms_dbfs.toFixed(1)} dBFS`

  statSent.textContent = String(preview.sent)
  statDropped.textContent = String(preview.dropped)
  statFailed.textContent = String(preview.failed)
  statQueued.textContent = String(preview.queued)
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

function applyStatus(result) {
  broadcastState.textContent = STATE_LABELS[result.state] ?? result.state
  broadcastState.dataset.state = result.state
  broadcastState.className = `badge badge-${result.state}`
  toggleBroadcast.textContent = result.state === 'live' ? 'Zatrzymaj transmisję' : 'Rozpocznij transmisję'

  const modeInput = form.querySelector(`input[name="distribution"][value="${result.mode}"]`)
  if (modeInput) modeInput.checked = true
  previousDistribution = result.mode

  if (result.tunnel_url) {
    tunnelBox.hidden = false
    tunnelUrl.value = result.tunnel_url
    if (result.tunnel_qr_svg) renderQr(result.tunnel_qr_svg)
  } else {
    tunnelBox.hidden = true
    tunnelUrl.value = ''
    tunnelQr.replaceChildren()
  }

  if (result.error) setStatus(result.error)
}

async function saveSettings() {
  if (!invoke) return
  const settings = Object.fromEntries(new FormData(form))
  try {
    await invoke('save_settings', { settings })
    setStatus('Zapisano.')
  } catch (error) {
    setStatus(String(error))
  }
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
    const settings = await invoke('load_settings')
    for (const [key, value] of Object.entries(settings)) {
      const input = form.querySelector(`input[name="${key}"][value="${value}"]`)
      if (input) input.checked = true
    }
    previousDistribution = currentDistribution()
    setStatus('Ustawienia zapisane na tym komputerze.')
  } catch {
    setStatus('Nie udało się wczytać ustawień.')
  }
}

async function loadAudioDevices() {
  if (!invoke) return
  try {
    const devices = await invoke('list_audio_devices')
    audioDevice.replaceChildren()
    for (const device of devices) {
      const option = document.createElement('option')
      option.value = device.id
      option.textContent = device.is_default ? `${device.name} (domyślne)` : device.name
      option.dataset.kind = device.kind
      audioDevice.append(option)
    }
    audioDevice.disabled = devices.length === 0
    if (devices.length === 0) {
      const option = document.createElement('option')
      option.textContent = 'Brak urządzeń wejściowych'
      audioDevice.append(option)
    }
  } catch {
    audioDevice.disabled = true
  }
}

async function loadBroadcastStatus() {
  if (!invoke) return
  try {
    applyStatus(await invoke('get_status'))
  } catch (error) {
    setStatus(String(error))
  }
}

form.addEventListener('change', async (event) => {
  if (!invoke || !event.target.name) return

  if (event.target.name === 'distribution' && broadcastState.dataset.state === 'live') {
    const next = currentDistribution()
    if (!window.confirm('Zmiana trybu zatrzyma transmisję na 1–2 s i uruchomi ją ponownie. Kontynuować?')) {
      const previous = form.querySelector(`input[name="distribution"][value="${previousDistribution}"]`)
      if (previous) previous.checked = true
      return
    }
    try {
      applyStatus(await invoke('stop_broadcast'))
      applyStatus(await invoke('switch_distribution', { mode: next }))
      await saveSettings()
      applyStatus(await invoke('start_broadcast', { mode: next, cloudflaredBin: null }))
      await refreshPreview()
    } catch (error) {
      setStatus(String(error))
      applyStatus(await invoke('get_status'))
    }
    return
  }

  if (event.target.name === 'translation') syncPreviewMode(event.target.value)
  previousDistribution = currentDistribution()
  await saveSettings()
})

audioDevice.addEventListener('change', async () => {
  const kind = audioDevice.selectedOptions[0]?.dataset.kind
  const input = form.querySelector(`input[name="audio_source"][value="${kind}"]`)
  if (!input || input.checked) return
  input.checked = true
  await saveSettings()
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
  toggleBroadcast.disabled = true
  try {
    const result =
      broadcastState.dataset.state === 'live'
        ? await invoke('stop_broadcast')
        : await invoke('start_broadcast', {
            mode: currentDistribution(),
            cloudflaredBin: null,
          })
    applyStatus(result)
    await refreshPreview()
  } catch (error) {
    setStatus(String(error))
  } finally {
    toggleBroadcast.disabled = false
  }
})

copyTunnel.addEventListener('click', async () => {
  if (!tunnelUrl.value) return
  try {
    await navigator.clipboard.writeText(tunnelUrl.value)
    setStatus('Skopiowano adres tunelu.')
  } catch {
    setStatus('Nie udało się skopiować adresu.')
  }
})

if (invoke) {
  invoke('version')
    .then((value) => {
      version.textContent = value
    })
    .catch(() => {
      // Wersja z Rusta jest tylko informacją; brak nie blokuje ustawień.
    })
}

window.__TAURI__?.event
  ?.listen?.('broadcast://preview', (event) => applyPreview(event.payload))
  ?.catch?.(() => {})

loadSettings()
loadAudioDevices()
refreshTokenStatus()
loadBroadcastStatus()
refreshPreview()
