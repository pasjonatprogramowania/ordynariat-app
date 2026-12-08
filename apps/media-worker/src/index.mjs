// Wejście procesu roboczego konwersji nagrań (ADR-0069).
// Konfiguracja z env: PB_URL, PB_MEDIA_WORKER_EMAIL, PB_MEDIA_WORKER_PASSWORD,
// opcjonalnie MEDIA_POLL_MS (domyślnie 5000). Hasło nigdy nie trafia do logów.
import { createPbClient, isAuthError, recoverStuck, runOnce } from './worker.mjs'

const baseUrl = process.env.PB_URL || 'http://127.0.0.1:8090'
const email = process.env.PB_MEDIA_WORKER_EMAIL || ''
const password = process.env.PB_MEDIA_WORKER_PASSWORD || ''
const pollMs = Number(process.env.MEDIA_POLL_MS || 5000)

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
await client.login(email, password)
logInfo('[media-worker] zalogowano kontem technicznym.')

const reset = await recoverStuck(client)
if (reset > 0) logInfo(`[media-worker] cofnięto do pending: ${reset}`)

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
process.on('SIGTERM', () => process.exit(0))
process.on('SIGINT', () => process.exit(0))

for (;;) {
  try {
    const summary = await runOnce(client)
    if (summary.processed + summary.failed > 0) {
      logInfo(`[media-worker] cykl: gotowe=${summary.processed} błędy=${summary.failed}`)
    }
  } catch (error) {
    // Token konta wygasa (PB: 14 dni) - bez ponownego logowania worker
    // przestałby cokolwiek robić do restartu kontenera.
    if (isAuthError(error)) {
      try {
        await client.login(email, password)
        logInfo('[media-worker] ponowne logowanie po wygaśnięciu tokenu.')
        const reset = await recoverStuck(client)
        if (reset > 0) logInfo(`[media-worker] cofnięto do pending: ${reset}`)
      } catch (loginError) {
        logError(`[media-worker] ponowne logowanie nieudane: ${loginError.message}`)
      }
    } else {
      // Komunikat bez treści tokenu: tylko opis operacji.
      logError(`[media-worker] błąd cyklu: ${error.message}`)
    }
  }
  await sleep(pollMs)
}
