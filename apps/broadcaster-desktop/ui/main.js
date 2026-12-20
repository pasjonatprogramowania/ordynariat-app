const invoke = window.__TAURI__?.core?.invoke

const form = document.querySelector('#settings')
const status = document.querySelector('#status')
const version = document.querySelector('#version')

function setStatus(text) {
  status.textContent = text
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
    setStatus('Ustawienia zapisane na tym komputerze.')
  } catch {
    setStatus('Nie udało się wczytać ustawień.')
  }
}

form.addEventListener('change', async () => {
  if (!invoke) return
  const settings = Object.fromEntries(new FormData(form))
  try {
    await invoke('save_settings', { settings })
    setStatus('Zapisano.')
  } catch {
    setStatus('Nie udało się zapisać ustawień.')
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

loadSettings()
