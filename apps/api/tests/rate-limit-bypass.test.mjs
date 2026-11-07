// S-12: PB_RATE_LIMITS_DISABLED=1 wyłącza limiter IP wyłącznie w jawnie
// dozwolonych środowiskach (development/local/test). Poza allowlistą flaga
// jest ignorowana (głośny log), żeby nikt nie wyłączył limitera w produkcji.
// Test czystej funkcji — bez Dockera.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { isRateLimitBypassAllowed } = require('../hooks/lib/rate-limit-env.js')

test('allowlista + flaga 1 (case-insensitive, trim) → true', () => {
  for (const env of ['development', 'DEVELOPMENT', ' local ', 'Test', 'test']) {
    for (const flag of ['1', ' 1 ']) {
      assert.equal(isRateLimitBypassAllowed(env, flag), true, `${env}/${flag}`)
    }
  }
})

test('production, staging, brak APP_ENV → false nawet z flagą 1', () => {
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
    assert.equal(isRateLimitBypassAllowed(env, '1'), false, String(env))
  }
})

test('development bez flagi albo z inną wartością → false', () => {
  for (const flag of [undefined, null, '', '   ', 'false', 'true', 'yes']) {
    assert.equal(isRateLimitBypassAllowed('development', flag), false, String(flag))
  }
})
