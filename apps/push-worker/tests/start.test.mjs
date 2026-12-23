// Start z prawdziwymi bibliotekami: pozostałe testy wstrzykują atrapy, więc nie zauważą,
// że nowa wersja `web-push` albo `pocketbase` eksportuje swoje funkcje inaczej.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ENTRY = fileURLToPath(new URL('../src/index.mjs', import.meta.url))

const start = (env) => {
  const { x, y, d } = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' })
  const point = [Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]
  const { status, stdout, stderr } = spawnSync(process.execPath, [ENTRY, '--once'], {
    encoding: 'utf8',
    timeout: 20_000,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      VAPID_PUBLIC_KEY: Buffer.concat(point).toString('base64url'),
      VAPID_PRIVATE_KEY: d,
      VAPID_SUBJECT: 'mailto:test@example.com',
      ...env,
    },
  })
  return { status, output: `${stdout}${stderr}` }
}

test('worker ładuje web-push i ustawia klucze VAPID', () => {
  const { status, output } = start({})
  assert.match(output, /brak PB_WORKER_EMAIL\/PB_WORKER_PASSWORD/)
  assert.equal(status, 0, output)
})

test('worker loguje się przez prawdziwego klienta PocketBase i zgłasza brak serwera', () => {
  const { status, output } = start({
    PB_URL: 'http://127.0.0.1:9',
    PB_WORKER_EMAIL: 'worker@example.com',
    PB_WORKER_PASSWORD: 'haslo-testowe',
  })
  assert.equal(status, 1, output)
  assert.match(output, /^push-worker: /m)
  assert.doesNotMatch(output, /TypeError|is not a function|is not a constructor|undefined/)
})
