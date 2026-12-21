// Wejście procesu roboczego konwersji nagrań (ADR-0069).
// Konfiguracja z env: PB_URL, PB_MEDIA_WORKER_EMAIL, PB_MEDIA_WORKER_PASSWORD,
// opcjonalnie MEDIA_POLL_MS (domyślnie 5000). Hasło nigdy nie trafia do logów.
import { createPbClient, isAuthError, recoverStuck, runOnce, withTimeout } from './worker.mjs'

const baseUrl = process.env.PB_URL || 'http://127.0.0.1:8090'
const email = process.env.PB_MEDIA_WORKER_EMAIL || ''
const password = process.env.PB_MEDIA_WORKER_PASSWORD || ''
const pollMs = Number(process.env.MEDIA_POLL_MS || 5000)
// Okresowa weryfikacja sesji (`auth-refresh`): PocketBase na `recordings`
// z unieważnionym tokenem zwraca 200 { items: [] } zamiast 401.
const authCheckMs = Number(process.env.MEDIA_AUTH_CHECK_MS || 15_000)
// Zawieszony odczyt strumienia nie może zablokować pętli na zawsze (zaobserwowane
// na żywym stosie: brak cykli przez godzinę po restarcie API w trakcie pobierania).
const cycleMs = Number(process.env.MEDIA_CYCLE_TIMEOUT_MS || 15 * 60_000)
// Po restarcie kontenera API pula połączeń undici potrafi być martwa na stałe
// (powtarzalne `fetch failed` przy zdrowym API). Restart procesu daje świeży
// DNS i nowe gniazda; polityka `unless-stopped` podnosi go z powrotem.
const restartAfterFailures = Number(process.env.MEDIA_RESTART_AFTER_FAILURES || 3)
let consecutiveFailures = 0

// Logi na stdout/stderr bez `console` (reguła no-console); format jak u innych procesów.
const logInfo = (message) => process.stdout.write(`${message}\n`)
const logError = (message) => process.stderr.write(`${message}\n`)

if (!email || !password) {
  logError('[media-worker] brak PB_MEDIA_WORKER_EMAIL/PB_MEDIA_WORKER_PASSWORD - worker pozostaje bezczynny.')
  // Bez sekretów nie ma czego robić; nie wychodzimy z kodem 1, żeby `restart: unless-stopped`
  // nie wpadał w pętlę restartów na lokalnym stacku bez konfiguracji.
  setInterval(() => {}, 1 << 30)
  await new Promise(() => {})
}

const client = createPbClient({ baseUrl })
// Start kontenerów bywa wyścigiem z API (ECONNREFUSED), a wyjście z procesu
// oznacza restart i błędną stronę w logach. Ponawiamy zamiast padać.
for (let attempt = 1; ; attempt += 1) {
  try {
    await client.login(email, password)
    break
  } catch (error) {
    if (attempt >= 10) throw error
    logError(`[media-worker] logowanie (próba ${attempt}): ${error.message}`)
    await new Promise((resolve) => setTimeout(resolve, 3000))
  }
}
logInfo('[media-worker] zalogowano kontem technicznym.')

const reset = await recoverStuck(client)
if (reset > 0) logInfo(`[media-worker] cofnięto do pending: ${reset}`)

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
process.on('SIGTERM', () => process.exit(0))
process.on('SIGINT', () => process.exit(0))

let lastAuthCheckAt = Date.now()

for (;;) {
  try {
    if (authCheckMs > 0 && Date.now() - lastAuthCheckAt >= authCheckMs) {
      await withTimeout(client.refreshAuth(), cycleMs)
      lastAuthCheckAt = Date.now()
    }
    const summary = await withTimeout(runOnce(client), cycleMs)
    consecutiveFailures = 0
    if (summary.processed + summary.failed > 0) {
      logInfo(`[media-worker] cykl: gotowe=${summary.processed} błędy=${summary.failed}`)
    }
  } catch (error) {
    // Token konta wygasa (PB: 14 dni) albo zostaje odwołany po rotacji hasła -
    // bez ponownego logowania worker przestałby widzieć nagrania `pending`.
    if (isAuthError(error)) {
      try {
        await client.login(email, password)
        lastAuthCheckAt = Date.now()
        consecutiveFailures = 0
        logInfo('[media-worker] ponowne logowanie po wygaśnięciu tokenu.')
        const reset = await recoverStuck(client)
        if (reset > 0) logInfo(`[media-worker] cofnięto do pending: ${reset}`)
      } catch (loginError) {
        logError(`[media-worker] ponowne logowanie nieudane: ${loginError.message}`)
      }
    } else if (error?.code === 'cycle_timeout') {
      // Nagranie mogło zostać w `processing`: cofamy, żeby kolejny cykl je podjął.
      logError(`[media-worker] ${error.message} — resetuję zawieszone nagrania.`)
      try {
        const reset = await recoverStuck(client)
        if (reset > 0) logInfo(`[media-worker] cofnięto do pending: ${reset}`)
      } catch (resetError) {
        logError(`[media-worker] reset nieudany: ${resetError.message}`)
      }
    } else {
      // Komunikat bez treści tokenu: tylko opis operacji.
      const cause = error?.cause?.code || error?.cause?.message || ''
      logError(`[media-worker] błąd cyklu: ${error.message}${cause ? ` (${cause})` : ''}`)
      // `fetch failed` to awaria warstwy połączeń (np. martwy adres po restarcie API),
      // a nie odpowiedź serwera — świeży proces naprawia to w sekundach.
      if (error?.message === 'fetch failed') {
        logError('[media-worker] warstwa połączeń zerwana — restart procesu.')
        process.exit(1)
      }
      consecutiveFailures += 1
      if (consecutiveFailures >= restartAfterFailures) {
        logError('[media-worker] brak połączenia z API — restart procesu (świeże połączenia).')
        process.exit(1)
      }
    }
  }
  await sleep(pollMs)
}
