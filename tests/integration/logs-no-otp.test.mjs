import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs } from './_auth.mjs'

const dir = mkdtempSync(join(tmpdir(), 'ordynariat-log-'))
const logFile = join(dir, 'api.log')
process.env.PB_TEST_LOG = logFile

// Sink PRZED serwerem: PB loguje treść maila (z kodem), gdy wysyłka SMTP
// nie powiedzie się, a test R-05 wymaga braku kodu w logu.
const sink = await startSink(1038)
const { base, cleanup } = await ensureTestServer({
  port: 8105,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1038',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
    OTP_MAX_PER_HOUR: '1000',
    PB_RATE_OTP_PER_HOUR: '1000',
    PB_RATE_AUTH_OTP_PER_HOUR: '1000',
  },
})
after(() => {
  sink.stop()
  cleanup()
  rmSync(dir, { recursive: true, force: true })
})

const uid = () =>
  `${Date.now().toString(36)}${process.pid.toString(36)}${Math.random().toString(36).slice(2, 6)}`

test('R-05: pełny przepływ OTP nie zapisuje kodu, otpId ani pełnego e-maila w logu', async () => {
  const email = `logs-${uid()}@example.com`
  const { token } = await loginAs(base, email)
  assert.ok(token)
  await new Promise((resolve) => setTimeout(resolve, 300))
  const log = readFileSync(logFile, 'utf8')
  assert.equal(/\b\d{6}\b/.test(log), false, 'log zawiera 6-cyfrowy kod')
  assert.equal(log.includes(email), false, 'log zawiera pełny adres e-mail')
  assert.equal(/otpId/i.test(log), false, 'log zawiera otpId')
  assert.match(log, /auth_result event=auth status=ok/)
})
