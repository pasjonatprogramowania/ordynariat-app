// S-12 (#290): worker nie wysyła żądań pod adres spoza usług push (subskrypcje sprzed walidacji
// w API). Lista hostów musi być ta sama co w apps/api/hooks/lib/pushEndpoint.js.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import apiLib from '../../api/hooks/lib/pushEndpoint.js'
import { guardSender, isAllowedPushEndpoint, PUSH_SERVICE_DOMAINS } from '../src/pushEndpoint.mjs'

const SAMPLES = [
  'https://fcm.googleapis.com/fcm/send/abc',
  'https://updates.push.services.mozilla.com/wpush/v2/x',
  'https://wns2-db5p.notify.windows.com/w/?token=x',
  'https://web.push.apple.com/x',
  'https://169.254.169.254/latest/meta-data',
  'http://api:8090/api/health',
  'https://push.example.org/sub/1',
  'https://user@fcm.googleapis.com/x',
  'https://fcm.googleapis.com:8443/x',
  '',
]

test('worker i API mają tę samą listę usług push i ten sam wynik walidacji', () => {
  assert.deepEqual(PUSH_SERVICE_DOMAINS, apiLib.PUSH_SERVICE_DOMAINS)
  for (const url of SAMPLES) {
    assert.equal(isAllowedPushEndpoint(url), apiLib.isAllowedPushEndpoint(url), url)
  }
})

test('guardSender: adres spoza usług push nie trafia do web-push i daje błąd 410', async () => {
  const calls = []
  const sender = guardSender({ sendNotification: async (sub) => calls.push(sub.endpoint) })
  await assert.rejects(
    sender.sendNotification({ endpoint: 'https://169.254.169.254/latest/meta-data', keys: {} }, '{}', {}),
    (err) => err.statusCode === 410,
  )
  assert.deepEqual(calls, [])
  await sender.sendNotification({ endpoint: 'https://fcm.googleapis.com/fcm/send/a', keys: {} }, '{}', {})
  assert.deepEqual(calls, ['https://fcm.googleapis.com/fcm/send/a'])
})
