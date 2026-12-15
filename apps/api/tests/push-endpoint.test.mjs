// S-12 (#290): adres i klucze subskrypcji Web Push. Push-worker wysyła POST pod `endpoint`,
// więc API przyjmuje tylko HTTPS do znanych usług push i poprawne klucze.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import lib from '../hooks/lib/pushEndpoint.js'

const P256DH = 'B' + 'Pq3x'.repeat(21) + 'Pq'
const AUTH = 'k7Qm2'.repeat(4) + 'xY'

test('isAllowedPushEndpoint: usługi push przeglądarek', () => {
  for (const url of [
    'https://fcm.googleapis.com/fcm/send/abc:APA91b-xyz',
    'https://android.googleapis.com/gcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/gAAAAA',
    'https://wns2-db5p.notify.windows.com/w/?token=BQYAAAB',
    'https://web.push.apple.com/QGf3_abc',
    'https://FCM.googleapis.com:443/fcm/send/abc',
  ]) {
    assert.equal(lib.isAllowedPushEndpoint(url), true, url)
  }
})

test('isAllowedPushEndpoint: odrzuca HTTP, obce hosty, adresy IP, porty i userinfo', () => {
  for (const url of [
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://push.example.org/sub/1',
    'https://fcm.googleapis.com.evil.example/x',
    'https://evilfcm.googleapis.com.example/x',
    'https://notfcm.googleapis.com/x',
    'https://169.254.169.254/latest/meta-data',
    'https://127.0.0.1/x',
    'https://[::1]/x',
    'https://10.0.0.5/x',
    'https://localhost/x',
    'https://api:8090/api/health',
    'https://fcm.googleapis.com:8443/fcm/send/abc',
    'https://user@fcm.googleapis.com/fcm/send/abc',
    'https://evil.example@fcm.googleapis.com/x',
    'https://fcm.googleapis.com\\@evil.example/x',
    'https://fcm.googleapis.com./x',
    'ftp://fcm.googleapis.com/x',
    'https://fcm.googleapis.com/x y',
    '',
    null,
    undefined,
    'https://fcm.googleapis.com/' + 'a'.repeat(1100),
  ]) {
    assert.equal(lib.isAllowedPushEndpoint(url), false, String(url))
  }
})

test('isValidP256dh i isValidAuthSecret: klucze base64url z PushSubscription.toJSON()', () => {
  assert.equal(P256DH.length, 87)
  assert.equal(AUTH.length, 22)
  assert.equal(lib.isValidP256dh(P256DH), true)
  assert.equal(lib.isValidP256dh(P256DH + '='), true)
  assert.equal(lib.isValidAuthSecret(AUTH), true)
  assert.equal(lib.isValidAuthSecret(AUTH + '=='), true)
  for (const bad of ['', 'k', 'p256dh-test', 'A' + P256DH.slice(1), P256DH + 'A', P256DH.replace('q', '+')]) {
    assert.equal(lib.isValidP256dh(bad), false, bad)
  }
  for (const bad of ['', 'a', 'auth-test', AUTH + 'A', AUTH.replace('Q', '/')]) {
    assert.equal(lib.isValidAuthSecret(bad), false, bad)
  }
})

test('validatePushSubscription: komunikat dla pierwszego błędnego pola albo null', () => {
  assert.equal(
    lib.validatePushSubscription({
      endpoint: 'https://fcm.googleapis.com/fcm/send/a',
      p256dh: P256DH,
      auth: AUTH,
    }),
    null,
  )
  assert.equal(
    lib.validatePushSubscription({ endpoint: 'https://push.example.org/a', p256dh: P256DH, auth: AUTH }),
    'endpoint',
  )
  assert.equal(
    lib.validatePushSubscription({
      endpoint: 'https://fcm.googleapis.com/fcm/send/a',
      p256dh: 'x',
      auth: AUTH,
    }),
    'p256dh',
  )
  assert.equal(
    lib.validatePushSubscription({
      endpoint: 'https://fcm.googleapis.com/fcm/send/a',
      p256dh: P256DH,
      auth: 'x',
    }),
    'auth',
  )
})
