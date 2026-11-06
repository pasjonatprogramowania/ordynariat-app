// #185, S-01: testowy endpoint OTP działa wyłącznie w jawnie dozwolonych
// środowiskach deweloperskich I tylko z flagą OTP_TEST_ENDPOINT_ENABLED=true.
// Test czystej funkcji — bez Dockera.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { isOtpTestEndpointEnabled } = require('../hooks/lib/otp-test-endpoint.js')

test('allowlista + jawna flaga true (case-insensitive, trim) → true', () => {
  for (const env of ['development', 'DEVELOPMENT', ' local ', 'Test', 'test']) {
    for (const flag of ['true', 'TRUE', ' true ']) {
      assert.equal(isOtpTestEndpointEnabled(env, flag), true, `${env}/${flag}`)
    }
  }
})

test('production, staging, brak APP_ENV → false nawet z flagą true', () => {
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
    assert.equal(isOtpTestEndpointEnabled(env, 'true'), false, String(env))
  }
})

test('development bez flagi albo z flagą false → false', () => {
  for (const flag of [undefined, null, '', '   ', 'false', 'FALSE', '1', 'yes']) {
    assert.equal(isOtpTestEndpointEnabled('development', flag), false, String(flag))
  }
})
