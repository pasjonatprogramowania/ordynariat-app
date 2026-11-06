// S-09: konto techniczne workera push — logowanie do push_worker, minimalne
// uprawnienia (push_outbox/push_subscriptions), brak dostępu do superuserów
// i brak możliwości tworzenia kont. Rotacja hasła przez ponowne uruchomienie
// provisioning scriptu (jak entrypoint API).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureTestServer } from './_server.mjs'
import { superToken, makePilgrimageApi } from './_auth.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const WORKER_SCRIPT = join(ROOT, 'apps', 'api', 'seed', 'worker.mjs')
const EMAIL = 'worker@example.com'
const PASSWORD = 'worker-haslo-12345'
const NEW_PASSWORD = 'worker-haslo-67890'

const { base, cleanup } = await ensureTestServer({ port: 8102, env: { TZ: 'UTC' } })
after(() => cleanup())

function provision(password) {
  const r = spawnSync(process.execPath, [WORKER_SCRIPT], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PB_URL: base,
      PB_ADMIN_EMAIL: process.env.PB_ADMIN_EMAIL || 'admin@example.com',
      PB_ADMIN_PASSWORD: process.env.PB_ADMIN_PASSWORD || 'admin-admin-12345',
      PB_WORKER_EMAIL: EMAIL,
      PB_WORKER_PASSWORD: password,
    },
  })
  assert.equal(r.status, 0, `provision: ${r.stdout} ${r.stderr}`)
}

async function auth(password) {
  let r
  for (let i = 0; i < 8; i++) {
    r = await fetch(`${base}/api/collections/push_worker/auth-with-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identity: EMAIL, password }),
    })
    if (r.status !== 429) break
    await new Promise((resolve) => setTimeout(resolve, 600))
  }
  return r
}

async function api(method, path, token, body) {
  const r = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  let data = null
  try {
    data = await r.json()
  } catch {
    // 204
  }
  return { status: r.status, body: data }
}

let workerToken
test('provisioning zakłada konto push_worker i worker loguje się hasłem', async () => {
  provision(PASSWORD)
  const r = await auth(PASSWORD)
  const text = await r.text()
  assert.equal(r.status, 200, `auth: ${r.status} ${text}`)
  workerToken = JSON.parse(text).token
  assert.ok(workerToken)
})

test('worker czyta i aktualizuje push_outbox, ale nie ma superuprawnień', async () => {
  const su = await superToken(base)
  const pg = await makePilgrimageApi(base, su)
  const created = await api('POST', '/api/collections/push_outbox/records', su, {
    pilgrimage: pg.id,
    title: 'Zmiana planu',
    body: '1 zmiana',
    url: `/plan/${pg.id}`,
    attempts: 0,
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))

  const list = await api('GET', '/api/collections/push_outbox/records?perPage=10', workerToken)
  assert.equal(list.status, 200, JSON.stringify(list.body))
  assert.ok(
    list.body.items.some((row) => row.id === created.body.id),
    'worker widzi kolejkę',
  )

  const patched = await api('PATCH', `/api/collections/push_outbox/records/${created.body.id}`, workerToken, {
    sent_at: new Date().toISOString(),
  })
  assert.equal(patched.status, 200, JSON.stringify(patched.body))

  const subs = await api('GET', '/api/collections/push_subscriptions/records?perPage=10', workerToken)
  assert.equal(subs.status, 200, JSON.stringify(subs.body))

  const superusers = await api('GET', '/api/collections/_superusers/records', workerToken)
  assert.ok([403, 404].includes(superusers.status), `superusers: ${superusers.status}`)

  const create = await api('POST', '/api/collections/push_worker/records', workerToken, {
    email: 'inny@example.com',
    password: 'inne-haslo-12345',
    passwordConfirm: 'inne-haslo-12345',
  })
  assert.equal(create.status, 403, 'worker nie tworzy kont')
})

test('rotacja hasła unieważnia stare poświadczenie', async () => {
  provision(NEW_PASSWORD)
  const old = await auth(PASSWORD)
  assert.equal(old.status, 400, `stare hasło: ${old.status}`)
  const fresh = await auth(NEW_PASSWORD)
  assert.equal(fresh.status, 200, await fresh.text())
})
