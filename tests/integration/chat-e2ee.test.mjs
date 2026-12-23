// ADR-0060: testy integracyjne szyfrowania end-to-end czatu na PocketBase 0.40.5.
// Serwer widzi wyłącznie szyfrogram i opakowane klucze; reguły + hooki pilnują
// członkostwa, jednego korzenia epoki klucza, rotacji i braku jawnej treści.
import test from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, makePilgrimageApi, superToken, uid } from './_auth.mjs'

const SECRET = 'TEST-E2E-123'
const fakeKey = (tag) => Buffer.from(`pub-${tag}`.padEnd(65, 'x')).toString('base64')
const fakeWrap = (tag) => Buffer.from(`wrapped-${tag}`.padEnd(120, 'y')).toString('base64')
const cipher = () => ({
  ciphertext: Buffer.from(`ct-${Math.random()}-${'z'.repeat(40)}`).toString('base64'),
  iv: Buffer.from('123456789012').toString('base64'),
})

test('czat E2E: klucze, członkostwo, rotacja i brak jawnej treści (PB 0.40.5)', async () => {
  const sink = await startSink(1041)
  let server = null
  try {
    server = await ensureTestServer({
      port: 8096,
      env: {
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: '1041',
        SMTP_TLS: 'false',
        CHAT_E2EE_KEK_V1: 'k'.repeat(32),
      },
    })
    const base = server.base
    const su = await superToken(base)
    const api = async (method, path, token, body) => {
      const r = await fetch(base + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: token } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const txt = await r.text()
      return { status: r.status, body: txt ? JSON.parse(txt) : null, raw: txt }
    }

    const pilgrimage = await makePilgrimageApi(base, su)
    const rooms = await api(
      'GET',
      `/api/collections/chat_rooms/records?filter=${encodeURIComponent(`pilgrimage="${pilgrimage.id}"`)}&perPage=50`,
      su,
    )
    const room = rooms.body.items.find((r) => !r.group)
    assert.ok(room, 'pokój pielgrzymki istnieje')

    const mkUser = async (label) => {
      const u = await loginAs(base, `e2e-${label}-${uid()}@example.com`)
      return u
    }
    const enroll = async (u, status = 'confirmed') => {
      const p = await api('POST', '/api/collections/participants/records', su, {
        user: u.user.id,
        pilgrimage: pilgrimage.id,
        first_name: 'Jan',
        last_name: 'Testowy',
        email: u.user.email,
        phone: '600100200',
        consent_processing: true,
        consent_version: '2026-12-14-v2',
        status,
      })
      assert.equal(p.status, 200, JSON.stringify(p.body))
      return p.body
    }
    const alice = await mkUser('alice')
    const bob = await mkUser('bob')
    const carol = await mkUser('carol') // członek bez klucza
    const eve = await mkUser('eve') // spoza pielgrzymki
    await enroll(alice)
    const bobPart = await enroll(bob)
    await enroll(carol)

    // --- klucze publiczne ---------------------------------------------------
    const pub = await api('POST', '/api/collections/chat_user_keys/records', alice.token, {
      user: alice.user.id,
      public_key: fakeKey('alice'),
    })
    assert.equal(pub.status, 200, JSON.stringify(pub.body))
    const stolen = await api('POST', '/api/collections/chat_user_keys/records', eve.token, {
      user: alice.user.id,
      public_key: fakeKey('evil'),
    })
    assert.notEqual(stolen.status, 200, 'nie można opublikować klucza w cudzym imieniu')
    assert.equal(
      (
        await api('POST', '/api/collections/chat_user_keys/records', bob.token, {
          user: bob.user.id,
          public_key: fakeKey('bob'),
        })
      ).status,
      200,
    )
    const anonKeys = await api('GET', '/api/collections/chat_user_keys/records', undefined)
    assert.ok(
      anonKeys.status === 403 || anonKeys.body?.items?.length === 0,
      'anonim nie czyta kluczy publicznych',
    )

    // --- kopia klucza (blob) tylko dla właściciela ---------------------------
    const bk = await api('POST', '/api/collections/chat_key_backups/records', alice.token, {
      user: alice.user.id,
      blob: '{"v":1,"ct":"AAAA"}',
    })
    assert.equal(bk.status, 200, JSON.stringify(bk.body))
    const bobSeesBackups = await api('GET', '/api/collections/chat_key_backups/records', bob.token)
    assert.equal(bobSeesBackups.body.items.length, 0, 'cudza kopia klucza jest niewidoczna')
    const aliceBackups = await api('GET', '/api/collections/chat_key_backups/records', alice.token)
    assert.equal(aliceBackups.body.items.length, 1)

    // --- auto-odzysk: reset tożsamości czyści stare warstwy odzysku (#743) ---
    const seal = (token, payload) =>
      api('POST', '/api/ordynariat/chat/e2ee/auto-recovery/seal', token, { payload })
    const unseal = (token) => api('POST', '/api/ordynariat/chat/e2ee/auto-recovery/unseal', token, {})
    const ownBackup = async (token) =>
      (await api('GET', '/api/collections/chat_key_backups/records', token)).body.items[0]

    assert.equal((await seal(alice.token, 'opakowany-kod')).status, 200)
    let bkRow = await ownBackup(alice.token)
    assert.equal(bkRow.auto_recovery_enabled, true)
    assert.ok(bkRow.auto_blob, 'kod zapieczętowany pod KEK serwera')

    // Aktualizacja tylko pól passkey nie rusza auto-odzysku.
    const passkeyPatch = await api(
      'PATCH',
      `/api/collections/chat_key_backups/records/${bkRow.id}`,
      alice.token,
      { passkey_blob: 'passkey-blob-1', passkey_credential_id: 'cred-1' },
    )
    assert.equal(passkeyPatch.status, 200, JSON.stringify(passkeyPatch.body))
    bkRow = await ownBackup(alice.token)
    assert.equal(bkRow.auto_recovery_enabled, true, 'passkey nie czyści auto-odzysku')
    assert.ok(bkRow.auto_blob)
    assert.equal(bkRow.passkey_blob, 'passkey-blob-1')

    // Reset tożsamości = nowy blob: stare warstwy odzysku znikają w tym samym zapisie.
    const resetPatch = await api(
      'PATCH',
      `/api/collections/chat_key_backups/records/${bkRow.id}`,
      alice.token,
      { blob: '{"v":1,"ct":"NOWY-KLUCZ"}' },
    )
    assert.equal(resetPatch.status, 200, JSON.stringify(resetPatch.body))
    bkRow = await ownBackup(alice.token)
    assert.equal(bkRow.auto_recovery_enabled, false, 'status auto-odzysku wyłączony')
    assert.equal(bkRow.auto_blob, '')
    assert.equal(bkRow.failed_unseal_attempts, 0)
    assert.equal(bkRow.unseal_locked_until, '')
    assert.equal(bkRow.passkey_blob, '', 'kopia passkey starej tożsamości usunięta')
    assert.equal(bkRow.passkey_credential_id, '')
    const unsealAfterReset = await unseal(alice.token)
    assert.equal(unsealAfterReset.status, 404, 'po resecie nie ma czego odpieczętować')
    assert.deepEqual(unsealAfterReset.body, { code: 'backup_not_found' })

    // Ponowne zapieczętowanie kodu nowej tożsamości po resecie działa.
    assert.equal((await seal(alice.token, 'opakowany-kod-2')).status, 200)
    bkRow = await ownBackup(alice.token)
    assert.equal(bkRow.auto_recovery_enabled, true)
    assert.ok(bkRow.auto_blob)

    // Osobny klucz dla każdej osoby (ADR-0120): szyfrogram Alicji podłożony w bazie
    // Bobowi nie otwiera się, choć Bob ma świeże logowanie i działającą własną kopię.
    const bobBackup = await api('POST', '/api/collections/chat_key_backups/records', bob.token, {
      user: bob.user.id,
      blob: '{"v":1,"ct":"BBBB"}',
    })
    assert.equal(bobBackup.status, 200, JSON.stringify(bobBackup.body))
    assert.equal((await seal(bob.token, 'kod-boba')).status, 200)
    const bobPath = `/api/collections/chat_key_backups/records/${bobBackup.body.id}`
    const bobBlob = (await ownBackup(bob.token)).auto_blob
    assert.equal((await api('PATCH', bobPath, su, { auto_blob: bkRow.auto_blob })).status, 200)
    const swapped = await unseal(bob.token)
    assert.equal(swapped.status, 500)
    assert.deepEqual(swapped.body, { code: 'unseal_failed' })
    assert.equal((await api('PATCH', bobPath, su, { auto_blob: bobBlob })).status, 200)
    const bobOpened = await unseal(bob.token)
    assert.equal(bobOpened.status, 200, JSON.stringify(bobOpened.body))
    assert.equal(bobOpened.body.payload, 'kod-boba')

    // Odpieczętowanie wymaga świeżego logowania kodem. Odświeżenie sesji nim nie jest,
    // także wtedy, gdy treść żądania wygląda jak logowanie kodem.
    const opened = await unseal(alice.token)
    assert.equal(opened.status, 200, JSON.stringify(opened.body))
    assert.ok(JSON.stringify(opened.body).includes('opakowany-kod-2'), 'właściciel dostaje swój kod')
    assert.equal((await unseal(alice.token)).status, 403, 'logowanie kodem działa raz')
    const refreshed = await api('POST', '/api/collections/users/auth-refresh', alice.token, { otpId: 'x' })
    assert.equal(refreshed.status, 200, JSON.stringify(refreshed.body))
    assert.equal((await unseal(refreshed.body.token)).status, 403, 'odświeżenie sesji to nie logowanie')

    // --- wiadomość jawna jest odrzucona (zanim powstanie klucz) --------------
    const plain = await api('POST', '/api/collections/chat_messages/records', alice.token, {
      room: room.id,
      body: SECRET,
      type: 'text',
      pilgrimage: pilgrimage.id,
      group: '',
    })
    assert.equal(plain.status, 400, 'wiadomość z jawnym tekstem jest odrzucona')

    // --- klucze pokoju: korzeń epoki, dystrybucja, członkostwo --------------
    const rk = (token, user, version, extra = {}) =>
      api('POST', '/api/collections/chat_room_keys/records', token, {
        room: room.id,
        user,
        key_version: version,
        wrapped_key: fakeWrap(`${user}-${version}`),
        ...extra,
      })
    const notHolder = await rk(bob.token, bob.user.id, 1, { epoch_root: false })
    assert.equal(notHolder.status, 400, 'bez korzenia nikt nie dopisuje kluczy')
    const root = await rk(alice.token, alice.user.id, 1, { epoch_root: true })
    assert.equal(root.status, 200, JSON.stringify(root.body))
    assert.equal(root.body.created_by, alice.user.id)
    const secondRoot = await rk(bob.token, bob.user.id, 1, { epoch_root: true })
    assert.equal(secondRoot.status, 400, 'drugi korzeń tej samej wersji odrzucony')
    const forOutsider = await rk(alice.token, eve.user.id, 1)
    assert.equal(forOutsider.status, 400, 'klucz nie trafia do osoby spoza pokoju')
    const forBob = await rk(alice.token, bob.user.id, 1)
    assert.equal(forBob.status, 200, JSON.stringify(forBob.body))
    const dup = await rk(alice.token, bob.user.id, 1)
    assert.equal(dup.status, 400, 'duplikat (room,user,version) odrzucony')
    const earlyRotation = await rk(alice.token, alice.user.id, 2, { epoch_root: true })
    assert.equal(earlyRotation.status, 400, 'rotacja bez powodu (nikt nie odszedł) odrzucona')

    const bobKeys = await api('GET', '/api/collections/chat_room_keys/records', bob.token)
    assert.equal(bobKeys.body.items.length, 1, 'członek widzi tylko własną kopię klucza')
    assert.equal(bobKeys.body.items[0].user, bob.user.id)
    const eveKeys = await api('GET', '/api/collections/chat_room_keys/records', eve.token)
    assert.equal(eveKeys.body.items.length, 0)

    // --- status kluczy pokoju -----------------------------------------------
    const status = await api('GET', `/api/ordynariat/chat/rooms/${room.id}/keys/status`, alice.token)
    assert.equal(status.status, 200, JSON.stringify(status.body))
    assert.equal(status.body.currentVersion, 1)
    assert.equal(status.body.rotationNeeded, false)
    const byUser = Object.fromEntries(status.body.members.map((m) => [m.user, m]))
    assert.deepEqual(byUser[alice.user.id].versions, [1])
    assert.deepEqual(byUser[bob.user.id].versions, [1])
    assert.deepEqual(byUser[carol.user.id].versions, [], 'carol nie ma jeszcze klucza')
    assert.equal(byUser[carol.user.id].publicKey, null, 'carol nie opublikowała klucza publicznego')
    assert.ok(byUser[alice.user.id].publicKey)
    assert.equal(
      (await api('GET', `/api/ordynariat/chat/rooms/${room.id}/keys/status`, eve.token)).status,
      403,
      'osoba spoza pokoju nie dostaje statusu',
    )

    // --- wiadomości ----------------------------------------------------------
    const msg = (token, extra) =>
      api('POST', '/api/collections/chat_messages/records', token, {
        room: room.id,
        body: '',
        type: 'text',
        pilgrimage: pilgrimage.id,
        group: '',
        ...extra,
      })
    const sent = await msg(alice.token, { ...cipher(), key_version: 1 })
    assert.equal(sent.status, 200, JSON.stringify(sent.body))
    assert.equal(sent.body.body, '')
    assert.equal(sent.body.key_version, 1)
    assert.equal(
      (await msg(alice.token, { ...cipher(), key_version: 2 })).status,
      400,
      'wersja klucza, której autor nie ma',
    )
    assert.equal(
      (await msg(carol.token, { ...cipher(), key_version: 1 })).status,
      400,
      'członek bez klucza nie pisze',
    )
    assert.equal(
      (await msg(alice.token, { body: SECRET, ...cipher(), key_version: 1 })).status,
      400,
      'jawny body obok szyfrogramu',
    )
    assert.equal(
      (await msg(alice.token, { ciphertext: 'x', iv: 'y', key_version: 1 })).status,
      400,
      'zbyt krótki szyfrogram/iv',
    )
    assert.equal((await msg(bob.token, { ...cipher(), key_version: 1 })).status, 200)
    assert.equal(
      (await msg(eve.token, { ...cipher(), key_version: 1 })).status,
      400,
      'spoza pokoju nie pisze',
    )

    // Przypięcie zaszyfrowanej wiadomości bez podanej treści: serwer nie zna tekstu, więc nie udaje
    // załącznika. Jeśli klient poda treść przypięcia, jest ona jawna z założenia (wybór użytkownika, ADR-0060).
    const pinned = await api('POST', '/api/collections/chat_pins/records', alice.token, {
      room: room.id,
      pilgrimage: pilgrimage.id,
      kind: 'pin',
      message: sent.body.id,
    })
    assert.equal(pinned.status, 200, JSON.stringify(pinned.body))
    assert.equal(pinned.body.body, 'Wiadomość zaszyfrowana')

    // Superuser i nie-członek widzą tylko szyfrogram; w odpowiedziach nie ma jawnej treści.
    const suList = await api(
      'GET',
      `/api/collections/chat_messages/records?filter=${encodeURIComponent(`room="${room.id}"`)}`,
      su,
    )
    assert.equal(suList.body.items.length, 2)
    assert.ok(!suList.raw.includes(SECRET))
    for (const m of suList.body.items) {
      assert.equal(m.body, '')
      assert.ok(m.ciphertext && m.iv && m.key_version === 1)
    }
    const eveList = await api(
      'GET',
      `/api/collections/chat_messages/records?filter=${encodeURIComponent(`room="${room.id}"`)}`,
      eve.token,
    )
    assert.equal(eveList.body.items.length, 0)

    // Push nie niesie treści.
    const outbox = await api('GET', '/api/collections/chat_push_outbox/records?perPage=100', su)
    assert.ok(outbox.body.items.length > 0, 'outbox zawiera powiadomienia')
    for (const row of outbox.body.items) {
      assert.ok(!String(row.body).includes(SECRET))
      assert.equal(row.body, 'Nowa wiadomość', 'push bez fragmentu treści')
    }

    // --- rotacja po odejściu członka -----------------------------------------
    const cancel = await api('PATCH', `/api/collections/participants/records/${bobPart.id}`, su, {
      status: 'cancelled',
    })
    assert.equal(cancel.status, 200, JSON.stringify(cancel.body))
    const status2 = await api('GET', `/api/ordynariat/chat/rooms/${room.id}/keys/status`, alice.token)
    assert.equal(status2.body.rotationNeeded, true, 'były członek trzyma klucz bieżącej wersji')
    const rootV2 = await rk(alice.token, alice.user.id, 2, { epoch_root: true })
    assert.equal(rootV2.status, 200, JSON.stringify(rootV2.body))
    assert.equal(
      (await rk(alice.token, carol.user.id, 2)).status,
      200,
      'dystrybucja nowej wersji do aktualnych członków',
    )
    assert.equal((await rk(alice.token, bob.user.id, 2)).status, 400, 'były członek nie dostaje nowej wersji')
    const status3 = await api('GET', `/api/ordynariat/chat/rooms/${room.id}/keys/status`, alice.token)
    assert.equal(status3.body.currentVersion, 2)
    assert.equal(status3.body.rotationNeeded, false)
    assert.equal((await msg(alice.token, { ...cipher(), key_version: 2 })).status, 200)
    assert.equal(
      (await msg(bob.token, { ...cipher(), key_version: 2 })).status,
      400,
      'były członek nie pisze (utrata dostępu)',
    )
    // Alice nadal trzyma v1, ale po rotacji nowe wiadomości muszą iść pod bieżącą wersją —
    // inaczej były członek (który zna v1) odczytałby wiadomość z szyfrogramu po wycieku bazy.
    const stale = await msg(alice.token, { ...cipher(), key_version: 1 })
    assert.equal(stale.status, 400, 'wiadomość pod nieaktualną wersją klucza odrzucona')
    assert.match(JSON.stringify(stale.body), /nieaktualn/i, 'komunikat mówi o nieaktualnym kluczu')
  } finally {
    await server?.cleanup()
    await sink.stop()
  }
})
