// Usługa wysyłki powiadomień push (ADR-0012 pkt 10).
// PocketBase tylko zapisuje kolejkę `push_outbox`, cała wysyłka dzieje się tutaj,
// bo JSVM nie liczy szyfrowania Web Push (ECDH + AES128GCM + ES256).
// Logika jest czysta i testowalna: runOnce przyjmuje wszystkie zależności
// przez wstrzykiwanie, zero importów sieciowych w tej funkcji.

import { fileURLToPath } from 'node:url'

const THROTTLE_MS = 15 * 60 * 1000
const SEND_TTL_SECONDS = 43200
const MAX_ATTEMPTS = 5

// Cache procesu: ostatnia wysyłka na pielgrzymkę (limit anty-lawinowy).
const lastSentAt = new Map()

// Kasuje cache limitu — wyłącznie do testów.
export function resetSendThrottle() {
  lastSentAt.clear()
}

function toIso(now) {
  if (now instanceof Date) return now.toISOString()
  return new Date(now).toISOString()
}

function nowMs(now) {
  return now instanceof Date ? now.getTime() : Number(now)
}

// Polska odmiana: 1 zmiana, 2-4 zmiany, 5+ zmian.
function changeWord(count) {
  if (count === 1) return 'zmiana'
  const lastDigit = count % 10
  const lastTwo = count % 100
  if (lastDigit >= 2 && lastDigit <= 4 && (lastTwo < 12 || lastTwo > 14)) return 'zmiany'
  return 'zmian'
}

function escapeFilterValue(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

function isGoneError(err) {
  const code = err?.statusCode
  return code === 404 || code === 410
}

// Jeden przebieg kolejki. Zwraca { outbox, sent, subscriptions, failed }.
export async function runOnce({ client, sender, logger = console, now = Date.now() }) {
  const currentIso = toIso(now)
  const currentMs = nowMs(now)
  const outbox = await client.listOutbox()
  let sent = 0
  let subscriptions = 0
  let failed = 0

  // Grupowanie po pielgrzymce, kolejność po `created`.
  const groups = new Map()
  for (const entry of outbox) {
    if (entry.attempts >= MAX_ATTEMPTS) continue // porzucone po 5 próbach
    const key = entry.pilgrimage
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(entry)
  }

  for (const [pilgrimageId, entries] of groups) {
    try {
      const last = lastSentAt.get(pilgrimageId)
      if (last !== undefined && currentMs - last < THROTTLE_MS) continue // limit 15 min
      const subs = await client.listSubscriptions(pilgrimageId)
      subscriptions += subs.length
      const newest = entries[entries.length - 1]
      const payload = JSON.stringify({
        title: 'Zmiana planu',
        body: `${entries.length} ${changeWord(entries.length)} w planie pielgrzymki`,
        url: newest.url || `/plan/${pilgrimageId}`,
        tag: `plan-${pilgrimageId}`,
      })
      let ok = 0
      let liveFailed = 0
      let lastError = ''
      for (const sub of subs) {
        try {
          await sender.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            payload,
            { TTL: SEND_TTL_SECONDS },
          )
          ok += 1
        } catch (err) {
          if (isGoneError(err)) {
            await client.deleteSubscription(sub.id) // martwa subskrypcja
          } else {
            failed += 1
            liveFailed += 1
            lastError = err?.message ?? String(err)
          }
        }
      }
      // `sent` = liczba powiadomień (grup), nie liczba subskrypcji.
      if (ok > 0) sent += 1
      if (ok > 0 || (subs.length > 0 && liveFailed === 0)) {
        // Dostarczono do co najmniej jednej subskrypcji albo nie ma żywych
        // subskrypcji (pusto / wszystkie martwe) — zamykamy wpisy.
        for (const entry of entries) await client.markSent(entry.id, currentIso)
        if (ok > 0) lastSentAt.set(pilgrimageId, currentMs) // limit 15 min liczy się od realnej wysyłki
      } else {
        // Żadne wysłanie się nie powiodło — retry w następnym przebiegu.
        for (const entry of entries) {
          await client.updateFailure(entry.id, entry.attempts + 1, lastError)
        }
      }
    } catch (err) {
      // Pojedyncza grupa nie zabija przebiegu.
      logger.error?.(`push-worker: grupa ${pilgrimageId}: ${err?.message ?? err}`)
    }
  }

  const summary = `outbox=${outbox.length} sent=${sent} subscriptions=${subscriptions} failed=${failed}`
  logger.info?.(summary)
  return { outbox: outbox.length, sent, subscriptions, failed }
}

// Adapter PocketBase dla CLI. Filtry z escape'em identyfikatorów.
function createPocketBaseClient(pb) {
  return {
    async listOutbox() {
      return pb.collection('push_outbox').getFullList({
        filter: 'sent_at = ""',
        sort: 'created',
      })
    },
    async listSubscriptions(pilgrimageId) {
      return pb.collection('push_subscriptions').getFullList({
        filter: `pilgrimage = "${escapeFilterValue(pilgrimageId)}"`,
      })
    },
    async markSent(id, sentAt) {
      await pb.collection('push_outbox').update(id, { sent_at: sentAt })
    },
    async updateFailure(id, attempts, lastError) {
      await pb.collection('push_outbox').update(id, { attempts, last_error: lastError })
    },
    async deleteSubscription(id) {
      await pb.collection('push_subscriptions').delete(id)
    },
  }
}

async function main() {
  const once = process.argv.includes('--once')
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, PB_WORKER_EMAIL, PB_WORKER_PASSWORD } =
    process.env
  const PB_URL = process.env.PB_URL ?? 'http://127.0.0.1:8090'

  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY || !VAPID_SUBJECT) {
    console.warn('push-worker: brak kluczy VAPID — funkcja wyłączona (kontener pozostaje bezczynny).')
    // Tryb usługi: nie kończ procesu, żeby Docker nie restartował go w pętli.
    // `--once` kończy się od razu (kod 0) — używane w diagnostyce.
    if (!once) setInterval(() => {}, 60 * 60 * 1000)
    return
  }

  // Importy dynamiczne tylko w CLI — runOnce ich nie potrzebuje (testy bez sieci).
  const { default: PocketBase } = await import('pocketbase')
  const { default: webPush } = await import('web-push')
  webPush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY)

  const pb = new PocketBase(PB_URL)
  const client = createPocketBaseClient(pb)
  const sender = {
    sendNotification: (sub, payload, opts) => webPush.sendNotification(sub, payload, opts),
  }

  if (!PB_WORKER_EMAIL || !PB_WORKER_PASSWORD) {
    console.error('push-worker: brak PB_WORKER_EMAIL/PB_WORKER_PASSWORD — funkcja wyłączona.')
    if (!once) setInterval(() => {}, 60 * 60 * 1000)
    return
  }

  // PocketBase nie odnawia tokenu sam. Każdy przebieg sprawdza ważność,
  // a odpowiedź 401/403 wymusza ponowne logowanie i jedną powtórkę.
  // Konto techniczne w dedykowanej kolekcji `push_worker` (S-09), nie superuser.
  const authenticate = async (force = false) => {
    if (!force && pb.authStore.isValid) return
    await pb.collection('push_worker').authWithPassword(PB_WORKER_EMAIL, PB_WORKER_PASSWORD)
  }

  const run = async () => {
    try {
      await authenticate()
      try {
        await runOnce({ client, sender, now: Date.now() })
      } catch (err) {
        const status = err?.status ?? err?.statusCode
        if (status !== 401 && status !== 403) throw err
        await authenticate(true)
        await runOnce({ client, sender, now: Date.now() })
      }
      return true
    } catch (err) {
      // Błąd logowania nie może zabić procesu i wywołać pętli restartów.
      console.error(`push-worker: ${err?.message ?? err}`)
      return false
    }
  }

  if (once) {
    if (!(await run())) process.exitCode = 1
    return
  }
  await run()
  setInterval(run, 60 * 1000)
}

// Pętla tylko przy bezpośrednim wywołaniu (nie przy imporcie w testach).
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main()
}

export { escapeFilterValue }
