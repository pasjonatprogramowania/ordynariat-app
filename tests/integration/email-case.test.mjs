// #965: e-mail z wielką literą nie może tworzyć drugiego, pustego konta.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureTestServer } from './_server.mjs'
import { loginAs, superToken, makePilgrimageApi, uid } from './_auth.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const HOOKS = join(ROOT, 'apps', 'api', 'hooks')

// Konto „zastane” (z wielką literą w bazie) powstaje na hookach sprzed poprawki.
const oldHooks = mkdtempSync(join(ROOT, 'apps', 'api', '.tmp-hooks-'))
cpSync(HOOKS, oldHooks, { recursive: true, filter: (src) => basename(src) !== 'emailNormalize.pb.js' })
after(() => rmSync(oldHooks, { recursive: true, force: true }))

const server = await ensureTestServer({ port: 8137, hooksDir: oldHooks })
after(() => server.cleanup())
const { base } = server
let su = await superToken(base)

async function api(method, path, body, token = su) {
  const r = await fetch(`${base}/api/collections/${path}`, {
    method,
    headers: { Authorization: token, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  })
  return { status: r.status, body: await r.json() }
}

const createUser = async (email, extra = {}, token = su) => {
  const r = await api(
    'POST',
    'users/records',
    { email, password: 'x'.repeat(20), passwordConfirm: 'x'.repeat(20), role: 'user', ...extra },
    token,
  )
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return r.body
}

/** Wszystkie konta z tym adresem, bez względu na wielkość liter. */
const accounts = async (email) => {
  const all = await api('GET', 'users/records?perPage=200')
  return all.body.items.filter((u) => u.email.toLowerCase() === email.toLowerCase())
}

const tag = uid()
const legacy = await createUser(`Legacy-${tag}@Example.com`)
const legacyKept = await createUser(`Kept-${tag}@Example.com`)
await server.restart(HOOKS)
su = await superToken(base)

const pilgrimage = await makePilgrimageApi(base, su)
const organizerMail = `org-${tag}@example.com`
await createUser(organizerMail, { role: 'admin', assigned_pilgrimage: pilgrimage.id, verified: true })
const organizer = (await loginAs(base, organizerMail)).token

test('konto założone z wielkimi literami + prośba o kod = jedno konto', async () => {
  const email = `Jan.Kowalski-${tag}@Example.com`
  const account = await createUser(email, { assigned_pilgrimage: pilgrimage.id }, organizer)
  assert.equal(account.email, email.toLowerCase())
  const { user } = await loginAs(base, email)
  assert.equal(user.id, account.id)
  assert.equal((await accounts(email)).length, 1)
})

test('zastane konto z wielką literą: kod loguje na nie, adres w bazie bez zmian', async () => {
  const { user } = await loginAs(base, legacy.email.toLowerCase())
  assert.equal(user.id, legacy.id)
  const found = await accounts(legacy.email)
  assert.deepEqual(
    found.map((u) => u.email),
    [legacy.email],
  )
})

test('zmiana innego pola nie przepisuje zastanego adresu; nowy adres jest małymi literami', async () => {
  const renamed = await api('PATCH', `users/records/${legacyKept.id}`, { name: 'Przykładowa Osoba' })
  assert.equal(renamed.body.email, legacyKept.email)
  const changed = await api('PATCH', `users/records/${legacyKept.id}`, { email: `New-${tag}@Example.com` })
  assert.equal(changed.body.email, `new-${tag}@example.com`)
})

test('uczestnik tworzony i zmieniany przez organizatora ma adres małymi literami', async () => {
  const created = await api(
    'POST',
    'participants/records',
    {
      pilgrimage: pilgrimage.id,
      first_name: 'Jan',
      last_name: 'Przykładowy',
      email: `Uczestnik-${tag}@Example.com`,
      phone: '+48 000 000 000',
      consent_processing: true,
    },
    organizer,
  )
  assert.equal(created.status, 200, JSON.stringify(created.body))
  assert.equal(created.body.email, `uczestnik-${tag}@example.com`)
  const updated = await api(
    'PATCH',
    `participants/records/${created.body.id}`,
    { email: `Inny-${tag}@Example.com` },
    organizer,
  )
  assert.equal(updated.body.email, `inny-${tag}@example.com`)
})

test('filtr email:lower (okno dodawania uczestnika) znajduje zastane konto', async () => {
  const filter = encodeURIComponent(`email:lower = "${legacy.email.toLowerCase()}"`)
  const r = await api('GET', `users/records?filter=${filter}`, undefined, organizer)
  assert.equal(r.status, 200)
  // Organizator widzi konto tylko w swoim zakresie; superuser zawsze.
  const all = await api('GET', `users/records?filter=${filter}`)
  assert.deepEqual(
    all.body.items.map((u) => u.id),
    [legacy.id],
  )
})
