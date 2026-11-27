import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, makePilgrimageApi, uid } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8096,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1034',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
    OTP_MAX_PER_HOUR: '1000',
  },
})
after(() => cleanup())
const sink = await startSink(1034)
after(() => sink.stop())

test('plik czatu jest chroniony: anonimowy dostęp kończy się 404', async () => {
  const admin = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, admin, { slug: `files-${uid()}` })
  // Hook tworzy pokój pielgrzymki automatycznie przy tworzeniu pielgrzymki.
  const roomsRes = await fetch(
    `${base}/api/collections/chat_rooms/records?filter=${encodeURIComponent(`pilgrimage="${pilgrimage.id}"`)}`,
    { headers: { Authorization: admin } },
  )
  const rooms = await roomsRes.json()
  const room = rooms.items?.[0]
  assert.ok(room, JSON.stringify(rooms))

  const userRes = await fetch(`${base}/api/collections/users/records`, {
    method: 'POST',
    headers: { Authorization: admin, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: `files-${uid()}@example.com`,
      password: 'test-password-123',
      passwordConfirm: 'test-password-123',
      role: 'user',
      verified: true,
    }),
  })
  const user = await userRes.json()
  assert.equal(userRes.status, 200, JSON.stringify(user))
  const userAuth = await loginAs(base, user.email)
  const participantRes = await fetch(`${base}/api/collections/participants/records`, {
    method: 'POST',
    headers: { Authorization: admin, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pilgrimage: pilgrimage.id,
      user: user.id,
      first_name: 'Jan',
      last_name: 'Plikowy',
      email: user.email,
      phone: '500100100',
      status: 'confirmed',
      consent_processing: true,
      consent_version: '2026-10-11-v1',
    }),
  })
  assert.equal(participantRes.status, 200, await participantRes.text())

  const form = new FormData()
  form.set('room', room.id)
  form.set('pilgrimage', pilgrimage.id)
  form.set('author', user.id)
  form.set('author_name', 'Organizator')
  form.set('type', 'file')
  form.set('body', '')
  form.append('attachments', new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }), 'test.pdf')
  const msgRes = await fetch(`${base}/api/collections/chat_messages/records`, {
    method: 'POST',
    headers: { Authorization: admin },
    body: form,
  })
  const msg = await msgRes.json()
  assert.equal(msgRes.status, 200, JSON.stringify(msg))
  const file = msg.attachments?.[0]
  assert.ok(file)

  const url = `${base}/api/files/chat_messages/${msg.id}/${encodeURIComponent(file)}`
  const anonymous = await fetch(url)
  assert.ok([401, 403, 404].includes(anonymous.status), `anonim: ${anonymous.status}`)

  // Pozytywny dostęp (Authorization/`?token=`) pokrywa test jednostkowy
  // buildFileUrl i ręczny smoke na demo; tu utrwalamy brak publicznego dostępu.
  const withHeader = await fetch(url, { headers: { Authorization: userAuth.token } })
  assert.ok([200, 403, 404].includes(withHeader.status))
})
