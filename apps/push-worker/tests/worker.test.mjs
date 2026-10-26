// Testy workera push (node:test, zero sieci — wstrzyknięte atrapy).
// Obejmuje kontrakt z ADR-0012 pkt 10 i C-03.
import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { runOnce, resetSendThrottle } from '../src/index.mjs'

const NOW = Date.parse('2027-08-15T04:00:00.000Z')

function makeClient({ outbox = [], subscriptions = [] } = {}) {
  const calls = { markSent: [], updateFailure: [], deleteSubscription: [] }
  const state = {
    outbox: outbox.map((e) => ({ attempts: 0, sent_at: '', last_error: '', ...e })),
    subscriptions: subscriptions.map((s) => ({ ...s })),
  }
  return {
    calls,
    state,
    async listOutbox() {
      return state.outbox.filter((e) => e.sent_at === '')
    },
    async listSubscriptions(pilgrimageId) {
      return state.subscriptions.filter((s) => s.pilgrimage === pilgrimageId)
    },
    async markSent(id, sentAt) {
      calls.markSent.push([id, sentAt])
      state.outbox.find((e) => e.id === id).sent_at = sentAt
    },
    async updateFailure(id, attempts, lastError) {
      calls.updateFailure.push([id, attempts, lastError])
      const entry = state.outbox.find((e) => e.id === id)
      entry.attempts = attempts
      entry.last_error = lastError
    },
    async deleteSubscription(id) {
      calls.deleteSubscription.push(id)
      state.subscriptions = state.subscriptions.filter((s) => s.id !== id)
    },
  }
}

function makeSender(behaviour = null) {
  const calls = []
  return {
    calls,
    async sendNotification(subscription, payload, options) {
      calls.push({ subscription, payload, options })
      if (behaviour) await behaviour(subscription)
    },
  }
}

const sub = (id, pilgrimage) => ({
  id,
  pilgrimage,
  endpoint: `https://push.example.org/sub/${id}`,
  p256dh: 'p256dh-test',
  auth: 'auth-test',
})

const entry = (id, pilgrimage, n) => ({
  id,
  pilgrimage,
  event: `ev${n}`,
  title: 'Zmiana planu',
  body: 'opis',
  url: `/plan/ev${n}`,
  created: new Date(NOW + n * 1000).toISOString(),
})

const logs = () => {
  const lines = { info: [], error: [] }
  return {
    lines,
    logger: { info: (m) => lines.info.push(m), error: (m) => lines.error.push(m) },
  }
}

beforeEach(() => resetSendThrottle())

describe('push-worker', () => {
  it('(a) 2 subskrypcje + 3 wpisy → po jednym wysłaniu na subskrypcję', async () => {
    const client = makeClient({
      outbox: [entry('o1', 'pielA', 1), entry('o2', 'pielA', 2), entry('o3', 'pielA', 3)],
      subscriptions: [sub('s1', 'pielA'), sub('s2', 'pielA')],
    })
    const sender = makeSender()
    const { logger } = logs()
    const result = await runOnce({ client, sender, logger, now: NOW })

    assert.equal(sender.calls.length, 2)
    assert.equal(result.sent, 1) // jedno powiadomienie (grupa), dwie subskrypcje
    assert.equal(result.subscriptions, 2)
    assert.equal(result.outbox, 3)
    const payload = JSON.parse(sender.calls[0].payload)
    assert.equal(payload.title, 'Zmiana planu')
    assert.match(payload.body, /3/)
    assert.equal(payload.url, '/plan/ev3') // url z najnowszego wpisu
    assert.equal(payload.tag, 'plan-pielA')
    assert.equal(sender.calls[0].options.TTL, 43200)
    // kształt subskrypcji dla web-push
    assert.equal(sender.calls[0].subscription.endpoint, 'https://push.example.org/sub/s1')
    assert.deepEqual(sender.calls[0].subscription.keys, { p256dh: 'p256dh-test', auth: 'auth-test' })
    // wszystkie 3 wpisy oznaczone jako wysłane
    assert.equal(client.calls.markSent.length, 3)
    assert.ok(client.state.outbox.every((e) => e.sent_at !== ''))
  })

  it('(b) błąd 410 → subskrypcja usunięta, wpisy oznaczone, brak wyjątku', async () => {
    const client = makeClient({ outbox: [entry('o1', 'pielB', 1)], subscriptions: [sub('s1', 'pielB')] })
    const gone = new Error('gone')
    gone.statusCode = 410
    const sender = makeSender(async () => {
      throw gone
    })
    const { logger } = logs()
    const result = await runOnce({ client, sender, logger, now: NOW })

    assert.deepEqual(client.calls.deleteSubscription, ['s1'])
    assert.equal(client.calls.markSent.length, 1)
    assert.equal(result.failed, 0)
  })

  it('(c) NEGATYWNY: błąd wysyłki → attempts+1, sent_at puste, retry w kolejnym przebiegu', async () => {
    const client = makeClient({ outbox: [entry('o1', 'pielC', 1)], subscriptions: [sub('s1', 'pielC')] })
    let fail = true
    const sender = makeSender(async () => {
      if (fail) throw new Error('boom')
    })
    const { logger } = logs()

    const first = await runOnce({ client, sender, logger, now: NOW })
    assert.equal(first.sent, 0)
    assert.equal(first.failed, 1)
    assert.deepEqual(
      client.calls.updateFailure.map((c) => [c[0], c[1]]),
      [['o1', 1]],
    )
    assert.match(client.calls.updateFailure[0][2], /boom/)
    assert.equal(client.state.outbox[0].sent_at, '')
    assert.equal(client.calls.markSent.length, 0)

    fail = false
    const second = await runOnce({ client, sender, logger, now: NOW + 60 * 1000 })
    assert.equal(second.sent, 1)
    assert.equal(client.calls.markSent.length, 1)
  })

  it('(d) pusty outbox → zero wysyłek i zero zapisów', async () => {
    const client = makeClient({ outbox: [], subscriptions: [sub('s1', 'pielD')] })
    const sender = makeSender()
    const { lines, logger } = logs()
    const result = await runOnce({ client, sender, logger, now: NOW })

    assert.equal(sender.calls.length, 0)
    assert.deepEqual(result, { outbox: 0, sent: 0, subscriptions: 0, failed: 0 })
    assert.equal(client.calls.markSent.length, 0)
    assert.equal(client.calls.updateFailure.length, 0)
    assert.equal(client.calls.deleteSubscription.length, 0)
    assert.match(lines.info[0], /outbox=0 sent=0 subscriptions=0 failed=0/)
  })

  it('(e) 5 wpisów w 10 minut → jedno powiadomienie', async () => {
    const outbox = [1, 2, 3, 4, 5].map((n) => entry(`o${n}`, 'pielE', n))
    const client = makeClient({ outbox, subscriptions: [sub('s1', 'pielE')] })
    const sender = makeSender()
    const { logger } = logs()
    await runOnce({ client, sender, logger, now: NOW + 10 * 60 * 1000 })

    assert.equal(sender.calls.length, 1)
    assert.match(JSON.parse(sender.calls[0].payload).body, /5/)
    assert.equal(client.calls.markSent.length, 5)
  })

  it('(g) NEGATYWNY: brak subskrypcji nie oznacza wpisów jako wysłane', async () => {
    const client = makeClient({ outbox: [entry('o1', 'pielG', 1)], subscriptions: [] })
    const sender = makeSender()
    const { logger } = logs()
    const result = await runOnce({ client, sender, logger, now: NOW })

    assert.equal(sender.calls.length, 0)
    assert.equal(result.sent, 0)
    assert.equal(result.subscriptions, 0)
    assert.equal(client.calls.markSent.length, 0)
    assert.equal(client.state.outbox[0].sent_at, '')
  })

  it('(f) NEGATYWNY prywatność: ładunek bez e-maila, telefonu i nazwiska', async () => {
    const client = makeClient({
      outbox: [
        { ...entry('o1', 'pielF', 1), title: 'Msza — Jan Kowalski', body: 'tel. 111222333, jan@example.com' },
      ],
      subscriptions: [sub('s1', 'pielF')],
    })
    const sender = makeSender()
    const { logger } = logs()
    await runOnce({ client, sender, logger, now: NOW })

    const payload = JSON.parse(sender.calls[0].payload)
    const text = `${payload.title} ${payload.body} ${payload.url}`
    assert.doesNotMatch(text, /[\w.+-]+@[\w-]+\.[\w.]+/)
    assert.doesNotMatch(text, /\d{9}/)
    assert.doesNotMatch(text, /Kowalski/)
  })
})
