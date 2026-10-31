// #185: testowy endpoint OTP działa wyłącznie w jawnie dozwolonych
// środowiskach deweloperskich. Test czystej funkcji — bez Dockera.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { isOtpTestEndpointEnabled } = require('../hooks/lib/otp-test-endpoint.js')

test('allowlista: development/local/test (case-insensitive, trim) → true', () => {
  for (const env of ['development', 'DEVELOPMENT', ' local ', 'Test', 'test']) {
    assert.equal(isOtpTestEndpointEnabled(env), true, String(env))
  }
})

test('production, staging, brak zmiennej → false', () => {
  for (const env of [
    'production',
    'PRODUCTION',
    ' production ',
    'staging',
    'prod',
    '',
    '   ',
    undefined,
    null,
  ]) {
    assert.equal(isOtpTestEndpointEnabled(env), false, String(env))
  }
})
