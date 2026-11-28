import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scanLogs } from '../../scripts/check-logs.mjs'

test('check-logs: console.log z e-mailem failuje', () => {
  const violations = scanLogs([{ path: 'apps/web/src/bad.ts', content: 'console.log(user.email)\n' }])
  assert.equal(violations.length > 0, true)
  assert.match(violations.join('\n'), /dane osobowe|bezpośrednie console/)
})

test('check-logs: logger jest dozwolony', () => {
  const violations = scanLogs([
    { path: 'packages/shared/src/logging/logger.ts', content: "console.log('ok')\n" },
  ])
  assert.deepEqual(violations, [])
})

test('check-logs: token w query failuje', () => {
  const violations = scanLogs([{ path: 'apps/web/src/x.ts', content: "fetch('/api?token=' + t)\n" }])
  assert.match(violations.join('\n'), /token w parametrze/)
})

test('check-logs: buildFileUrl może użyć tokenu w query (pliki protected)', () => {
  const violations = scanLogs([
    {
      path: 'packages/api-client/src/client.ts',
      content: 'return token ? `${url}?token=${token}` : url\n',
    },
  ])
  assert.deepEqual(violations, [])
})

test('check-logs: testy nie są skanowane', () => {
  const violations = scanLogs([{ path: 'packages/shared/src/x.test.ts', content: "console.log('123456')\n" }])
  assert.deepEqual(violations, [])
})
