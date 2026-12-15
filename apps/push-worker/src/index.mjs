// Usługa wysyłki powiadomień push (ADR-0012 pkt 10, ADR-0048).
// PocketBase tylko zapisuje kolejki `push_outbox`/`chat_push_outbox`, cała wysyłka dzieje się tutaj,
// bo JSVM nie liczy szyfrowania Web Push (ECDH + AES128GCM + ES256).
// Logika jest czysta i testowalna: runOnce przyjmuje wszystkie zależności
// przez wstrzykiwanie, zero importów sieciowych w tej funkcji.

import { fileURLToPath } from 'node:url'
import { guardSender } from './pushEndpoint.mjs'

const THROTTLE_MS = 15 * 60 * 1000
const SEND_TTL_SECONDS = 43200
const MAX_ATTEMPTS = 5
const CHAT_MAX_ATTEMPTS = 5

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

// Limit ładunku Web Push to ~4 KB po zaszyfrowaniu przez przeglądarkę; zostawiamy zapas.
const CHAT_PAYLOAD_MAX = 3072

// ADR-0063 pkt 4: wzmianka niesie szyfrogram podglądu (dostawca push widzi tylko szyfrogram,
// jak serwer); Service Worker odszyfrowuje go kluczem pokoju z urządzenia. Za duży = bez podglądu.
export function chatPayload(entry) {
  const base = {
    title: entry.title || 'Nowa wiadomość',
    body: entry.body || '',
    url: entry.url || '/chat',
    tag: `chat-${entry.room || 'room'}`,
  }
  const p = entry.cipher_preview
  if (p && typeof p === 'object' && p.ciphertext && p.iv) {
    const withPreview = JSON.stringify({
      ...base,
      e2ee: {
        user: entry.user,
        room: entry.room,
        ciphertext: String(p.ciphertext),
        iv: String(p.iv),
        version: Number(p.version) || 0,
        author: String(p.author || ''),
      },
    })
    if (withPreview.length <= CHAT_PAYLOAD_MAX) return withPreview
  }
  return JSON.stringify(base)
}

// Przebieg kolejki czatu (chat_push_outbox) — per odbiorca, bez throttlingu grupowego.
export async function runChatOnce({ client, sender, logger = console, now = Date.now() }) {
  if (typeof client.listChatOutbox !== 'function') return { chat: 0, chatSent: 0, chatFailed: 0 }
  const currentIso = toIso(now)
  let outbox = []
  try {
    outbox = await client.listChatOutbox()
  } catch {
    return { chat: 0, chatSent: 0, chatFailed: 0 }
  }
  let chatSent = 0
  let chatFailed = 0

  for (const entry of outbox) {
    try {
      if ((entry.attempts || 0) >= CHAT_MAX_ATTEMPTS) continue
      const userId = entry.user
      let subs
      try {
        subs = await client.listSubscriptionsByUser(userId)
      } catch (err) {
        chatFailed += 1
        const message = err?.message ?? String(err)
        try {
          await client.updateChatFailure(entry.id, (entry.attempts || 0) + 1, message)
        } catch {
          /* ignore */
        }
        continue
      }
      if (!subs || subs.length === 0) {
        try {
          await client.deleteChatOutbox(entry.id)
        } catch {
          try {
            await client.markChatSent(entry.id, currentIso)
          } catch {
            /* ignore */
          }
        }
        continue
      }
      const payload = chatPayload(entry)
      let okCount = 0
      let lastError = ''
      for (const sub of subs) {
        try {
          await sender.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            payload,
            { TTL: SEND_TTL_SECONDS },
          )
          okCount += 1
        } catch (err) {
          if (isGoneError(err)) {
            try {
              await client.deleteSubscription(sub.id)
            } catch {
              /* ignore */
            }
          } else {
            chatFailed += 1
            lastError = err?.message ?? String(err)
          }
        }
      }
      if (okCount > 0) {
        chatSent += 1
        try {
          await client.deleteChatOutbox(entry.id)
        } catch {
          try {
            await client.markChatSent(entry.id, currentIso)
          } catch {
            /* ignore */
          }
        }
      } else {
        try {
          await client.updateChatFailure(entry.id, (entry.attempts || 0) + 1, lastError)
        } catch {
          /* ignore */
        }
      }
    } catch (err) {
      logger.error?.(`push-worker: chat ${entry?.id}: ${err?.message ?? err}`)
    }
  }
  return { chat: outbox.length, chatSent, chatFailed }
}

// Jeden przebieg kolejki planu (push_outbox). Zachowuje kontrakt z ADR-0012 pkt 10 i C-03.
export async function runOnce({ client, sender, logger = console, now = Date.now() }) {
  const currentIso = toIso(now)
  const currentMs = nowMs(now)
  const outbox = await client.listOutbox()
  let sent = 0
  let subscriptions = 0
  let failed = 0

  // Grupowanie per pielgrzymka - tylko oczekujące i poniżej limitu prób.
  const groups = new Map()
  for (const entry of outbox) {
    if (entry.attempts >= MAX_ATTEMPTS) continue
    const key = entry.pilgrimage
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(entry)
  }

  for (const [pilgrimageId, entries] of groups) {
    try {
      const last = lastSentAt.get(pilgrimageId)
      if (last !== undefined && currentMs - last < THROTTLE_MS) continue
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
            // 404/410 = subskrypcja wygasła; kasujemy ją bez retry.
            await client.deleteSubscription(sub.id)
          } else {
            // Błąd przejściowy - wpis zostaje w kolejce z inkrementem attempts.
            failed += 1
            liveFailed += 1
            lastError = err?.message ?? String(err)
          }
        }
      }
      if (ok > 0) sent += 1
      if (ok > 0 || (subs.length > 0 && liveFailed === 0)) {
        // Dostarczono do co najmniej jednej subskrypcji albo nie ma żywych
        // subskrypcji (pusto / wszystkie martwe) - zamykamy wpisy.
        for (const entry of entries) await client.markSent(entry.id, currentIso)
        if (ok > 0) lastSentAt.set(pilgrimageId, currentMs) // limit 15 min liczy się od realnej wysyłki
      } else {
        // Żadne wysłanie się nie powiodło - retry w następnym przebiegu.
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
    async listSubscriptionsByUser(userId) {
      return pb.collection('push_subscriptions').getFullList({
        filter: `user = "${escapeFilterValue(userId)}"`,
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
    async listChatOutbox() {
      try {
        return await pb
          .collection('chat_push_outbox')
          .getFullList({ filter: 'sent_at = ""', sort: 'created' })
      } catch {
        return []
      }
    },
    async markChatSent(id, sentAt) {
      await pb.collection('chat_push_outbox').update(id, { sent_at: sentAt })
    },
    async updateChatFailure(id, attempts, lastError) {
      await pb.collection('chat_push_outbox').update(id, { attempts, last_error: lastError })
    },
    async deleteChatOutbox(id) {
      await pb.collection('chat_push_outbox').delete(id)
    },
  }
}

async function main() {
  const once = process.argv.includes('--once')
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, PB_WORKER_EMAIL, PB_WORKER_PASSWORD } =
    process.env
  const PB_URL = process.env.PB_URL ?? 'http://127.0.0.1:8090'

  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY || !VAPID_SUBJECT) {
    console.warn('push-worker: brak kluczy VAPID - funkcja wyłączona (kontener pozostaje bezczynny).')
    // Tryb usługi: nie kończ procesu, żeby Docker nie restartował kontenera w pętli.
    // `--once` kończy się od razu, żeby test/CI nie wisiał.
    if (!once) setInterval(() => {}, 60 * 60 * 1000)
    return
  }

  const { default: PocketBase } = await import('pocketbase')
  const { default: webPush } = await import('web-push')
  webPush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY)

  const pb = new PocketBase(PB_URL)
  const client = createPocketBaseClient(pb)
  // S-12: adres spoza usług push nie wychodzi z workera (subskrypcje sprzed walidacji w API).
  const sender = guardSender({
    sendNotification: (sub, payload, opts) => webPush.sendNotification(sub, payload, opts),
  })

  if (!PB_WORKER_EMAIL || !PB_WORKER_PASSWORD) {
    console.error('push-worker: brak PB_WORKER_EMAIL/PB_WORKER_PASSWORD - funkcja wyłączona.')
    if (!once) setInterval(() => {}, 60 * 60 * 1000)
    return
  }

  const authenticate = async (force = false) => {
    if (!force && pb.authStore.isValid) return
    await pb.collection('push_worker').authWithPassword(PB_WORKER_EMAIL, PB_WORKER_PASSWORD)
  }

  const run = async () => {
    try {
      await authenticate()
      try {
        await runOnce({ client, sender, now: Date.now() })
        await runChatOnce({ client, sender, now: Date.now() })
      } catch (err) {
        const status = err?.status ?? err?.statusCode
        if (status !== 401 && status !== 403) throw err
        await authenticate(true)
        await runOnce({ client, sender, now: Date.now() })
        await runChatOnce({ client, sender, now: Date.now() })
      }
      return true
    } catch (err) {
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main()
}

export { escapeFilterValue }
