import { beforeEach, describe, expect, it } from 'vitest'
import {
  ChatCryptoError,
  createPrfRecoveryBlob,
  encryptMessage,
  generateIdentity,
  generateRoomKey,
  wrapRoomKey,
} from '@ordynariat/shared'
import { ApiError } from '../http.js'
import { ChatE2ee, type ChatKeyTransport, type RoomKeyStatus } from './chatE2ee.js'
import { createMemoryKeyStore, type KeyStore } from './keyStore.js'

/** Atrapa serwera odwzorowująca reguły hooka `chatKeys.pb.js` (członkostwo, korzeń epoki, rotacja). */
class FakeServer {
  members: Record<string, string[]> = {}
  rows: Array<{ room: string; user: string; version: number; wrapped: string; root: boolean; by: string }> =
    []
  pub = new Map<string, string>()
  backups = new Map<string, string>()
  /** Włączane w testach auto-odzysku; domyślnie wyłączone, by stare scenariusze zostały bez zmian. */
  autoRecoveryEnabled = false
  sealedAuto = new Map<string, string>()
  passkeys = new Map<string, { passkeyBlob: string; credentialId: string }>()
  offline = false
  log: string[] = []

  transportFor(me: string): ChatKeyTransport {
    const guard = () => {
      if (this.offline) throw new Error('offline')
    }
    return {
      getRoomStatus: async (room): Promise<RoomKeyStatus> => {
        guard()
        const members = this.members[room] ?? []
        if (!members.includes(me)) throw new ApiError('Forbidden', 403, 'forbidden')
        const rows = this.rows.filter((r) => r.room === room)
        const current = Math.max(0, ...rows.map((r) => r.version))
        return {
          currentVersion: current,
          rotationNeeded: rows.some((r) => r.version === current && !members.includes(r.user)),
          members: members.map((u) => ({
            user: u,
            publicKey: this.pub.get(u) ?? null,
            versions: rows.filter((r) => r.user === u).map((r) => r.version),
          })),
        }
      },
      getOwnRoomKey: async (room, version) => {
        guard()
        return (
          this.rows.find((r) => r.room === room && r.user === me && r.version === version)?.wrapped ?? null
        )
      },
      createRoomKey: async (i) => {
        guard()
        const members = this.members[i.room] ?? []
        if (!members.includes(me) || !members.includes(i.user)) return false
        const rows = this.rows.filter((r) => r.room === i.room)
        const current = Math.max(0, ...rows.map((r) => r.version))
        const isNew = i.keyVersion === current + 1
        if (isNew) {
          const needed = rows.some((r) => r.version === current && !members.includes(r.user))
          if ((current > 0 && !needed) || i.user !== me || !i.epochRoot) return false
        } else if (i.keyVersion <= current) {
          if (i.epochRoot || !rows.some((r) => r.user === me && r.version === i.keyVersion)) return false
        } else return false
        if (rows.some((r) => r.user === i.user && r.version === i.keyVersion)) return false
        this.log.push(i.wrappedKey)
        this.rows.push({
          room: i.room,
          user: i.user,
          version: i.keyVersion,
          wrapped: i.wrappedKey,
          root: isNew,
          by: me,
        })
        return true
      },
      deleteOwnRoomKeys: async () => {
        guard()
        this.rows = this.rows.filter((r) => r.user !== me)
      },
      deleteOwnRoomKey: async (room, version) => {
        guard()
        this.rows = this.rows.filter((r) => !(r.user === me && r.room === room && r.version === version))
      },
      getPublicKey: async () => {
        guard()
        return this.pub.get(me) ?? null
      },
      publishPublicKey: async (key) => {
        guard()
        this.pub.set(me, key)
        this.log.push(key)
      },
      getBackup: async () => {
        guard()
        return this.backups.get(me) ?? null
      },
      saveBackup: async (blob) => {
        guard()
        this.backups.set(me, blob)
        this.log.push(blob)
      },
      sealAutoRecovery: async (payload) => {
        guard()
        if (!this.autoRecoveryEnabled) return false
        this.sealedAuto.set(me, payload)
        return true
      },
      unsealAutoRecovery: async () => {
        guard()
        if (!this.autoRecoveryEnabled) return null
        return this.sealedAuto.get(me) ?? null
      },
      disableAutoRecovery: async () => {
        guard()
        this.sealedAuto.delete(me)
        this.autoRecoveryEnabled = false
      },
      savePasskeyBackup: async (input) => {
        guard()
        this.passkeys.set(me, input)
      },
      getPasskeyBackup: async () => {
        guard()
        return this.passkeys.get(me) ?? null
      },
      getBackupStatus: async () => {
        guard()
        return {
          hasBackup: this.backups.has(me),
          autoRecoveryEnabled: this.autoRecoveryEnabled && this.sealedAuto.has(me),
          hasPasskey: this.passkeys.has(me),
        }
      },
    }
  }
}

const mkClient = (server: FakeServer, user: string) =>
  new ChatE2ee({ userId: user, transport: server.transportFor(user), store: createMemoryKeyStore() })

describe('ChatE2ee (ADR-0060)', () => {
  let server: FakeServer
  beforeEach(() => {
    server = new FakeServer()
    server.members.room1 = ['alice', 'bob']
  })

  it('pierwsze logowanie: tworzy tożsamość, publikuje klucz publiczny i kopię z kodem odzyskiwania', async () => {
    const alice = mkClient(server, 'alice')
    expect(await alice.init()).toBe('needs_setup')
    const { recoveryCode } = await alice.setup()
    expect(recoveryCode).toMatch(/^[A-HJ-NP-Z2-9]{5}(-[A-HJ-NP-Z2-9]{5}){3}$/)
    expect(server.pub.get('alice')).toBeTruthy()
    expect(server.backups.get('alice')).toBeTruthy()
    expect(server.backups.get('alice')).not.toContain(recoveryCode)
    expect(await alice.init()).toBe('ready')
  })

  it('dwie osoby wymieniają wiadomości; serwer widzi tylko opakowane klucze i szyfrogram', async () => {
    const alice = mkClient(server, 'alice')
    const bob = mkClient(server, 'bob')
    await alice.init()
    await alice.setup()
    await bob.init()
    await bob.setup()

    expect(await alice.prepareRoom('room1')).toMatchObject({ state: 'ready', version: 1 })
    expect(await bob.prepareRoom('room1')).toMatchObject({ state: 'ready', version: 1 })

    const sent = await alice.encrypt('room1', 'TEST-E2E-123')
    expect(sent.keyVersion).toBe(1)
    expect(JSON.stringify(sent)).not.toContain('TEST-E2E-123')
    const text = await bob.decrypt('room1', { ...sent, author: 'alice' })
    expect(text).toBe('TEST-E2E-123')
    expect(server.log.join('|')).not.toContain('TEST-E2E-123')
  })

  it('członek bez klucza publicznego dostaje klucz dopiero po konfiguracji (historia czytelna)', async () => {
    server.members.room1 = ['alice', 'bob', 'carol']
    const alice = mkClient(server, 'alice')
    const bob = mkClient(server, 'bob')
    const carol = mkClient(server, 'carol')
    for (const c of [alice, bob]) {
      await c.init()
      await c.setup()
    }
    await alice.prepareRoom('room1')
    const m = await alice.encrypt('room1', 'stara wiadomość')

    await carol.init()
    await carol.setup()
    expect((await carol.prepareRoom('room1')).state).toBe('waiting')
    await alice.prepareRoom('room1') // dystrybutor opakowuje klucz dla Carol
    expect((await carol.prepareRoom('room1')).state).toBe('ready')
    expect(await carol.decrypt('room1', { ...m, author: 'alice' })).toBe('stara wiadomość')
  })

  it('rotacja po usunięciu członka: nowe wiadomości są nieczytelne dla byłego członka', async () => {
    const alice = mkClient(server, 'alice')
    const bob = mkClient(server, 'bob')
    for (const c of [alice, bob]) {
      await c.init()
      await c.setup()
    }
    await alice.prepareRoom('room1')
    await bob.prepareRoom('room1')
    const old = await alice.encrypt('room1', 'przed')

    server.members.room1 = ['alice'] // bob usunięty
    expect(await alice.prepareRoom('room1')).toMatchObject({ state: 'ready', version: 2 })
    const fresh = await alice.encrypt('room1', 'po rotacji')
    expect(fresh.keyVersion).toBe(2)
    await expect(bob.decrypt('room1', { ...fresh, author: 'alice' })).rejects.toBeInstanceOf(ChatCryptoError)
    expect(await bob.decrypt('room1', { ...old, author: 'alice' })).toBe('przed')
  })

  it('po rotacji członek bez nowego klucza nie szyfruje pod starą wersją (zostaje „waiting")', async () => {
    server.members.room1 = ['alice', 'bob', 'carol']
    const alice = mkClient(server, 'alice')
    const bob = mkClient(server, 'bob')
    const carol = mkClient(server, 'carol')
    for (const c of [alice, bob, carol]) {
      await c.init()
      await c.setup()
    }
    await alice.prepareRoom('room1')
    await carol.prepareRoom('room1') // jeszcze nie ma kopii
    await alice.prepareRoom('room1') // dystrybucja v1 do Bob i Carol
    await carol.prepareRoom('room1')
    expect((await carol.encrypt('room1', 'v1 działa')).keyVersion).toBe(1)

    server.members.room1 = ['alice', 'carol'] // Bob odchodzi
    await alice.prepareRoom('room1') // rotacja do v2
    // Stan „Carol jeszcze nie dostała v2" (dystrybutor nie zdążył / była offline).
    server.rows = server.rows.filter((r) => !(r.user === 'carol' && r.version === 2))
    expect(await carol.prepareRoom('room1')).toMatchObject({ state: 'waiting', version: 2 })
    // Carol trzyma v1, ale serwer odrzuciłby v1 — silnik w ogóle nie szyfruje starym kluczem.
    await expect(carol.encrypt('room1', 'pod starą wersją')).rejects.toMatchObject({ code: 'no_key' })

    await alice.prepareRoom('room1') // dystrybucja v2 do Carol
    expect(await carol.prepareRoom('room1')).toMatchObject({ state: 'ready', version: 2 })
    expect((await carol.encrypt('room1', 'po rotacji')).keyVersion).toBe(2)
  })

  it('zatruta kopia klucza (nierozpakowywalna) jest usuwana, a dystrybutor opakowuje ponownie', async () => {
    const alice = mkClient(server, 'alice')
    const bob = mkClient(server, 'bob')
    for (const c of [alice, bob]) {
      await c.init()
      await c.setup()
    }
    await alice.prepareRoom('room1')
    // Ktoś z pokoju wstawił Bobowi śmieci pod (room1, v1) zamiast prawdziwej kopii klucza.
    const bobRow = server.rows.find((r) => r.user === 'bob' && r.room === 'room1' && r.version === 1)!
    bobRow.wrapped = Buffer.from('smieci'.repeat(30)).toString('base64')
    expect((await bob.prepareRoom('room1')).state).toBe('waiting')
    expect(
      server.rows.some((r) => r.user === 'bob' && r.room === 'room1'),
      'zatruty wiersz został usunięty przez właściciela',
    ).toBe(false)

    await alice.prepareRoom('room1') // dopisuje Boba od nowa
    expect(await bob.prepareRoom('room1')).toMatchObject({ state: 'ready', version: 1 })
    const m = await alice.encrypt('room1', 'po naprawie')
    expect(await bob.decrypt('room1', { ...m, author: 'alice' })).toBe('po naprawie')
  })

  // Budżet 20 s, nie domyślne 5 s: test generuje klucze dla czterech klientów i robi trzy
  // rotacje. Przed zmianą dwa z trzech przebiegów izolowanych przekroczyły 5 s (5191 ms,
  // 5088 ms); po zmianie trzy przebiegi: 4369–4592 ms. Asercje bez zmian.
  it('zatruta kopia STARSZEJ wersji nie blokuje pokoju: wiersz usunięty, dystrybucja reszty działa', async () => {
    server.members.room1 = ['alice', 'bob', 'carol']
    const [alice, bob, carol, dave] = ['alice', 'bob', 'carol', 'dave'].map((u) => mkClient(server, u))
    for (const c of [alice!, bob!, carol!, dave!]) {
      await c.init()
      await c.setup()
    }
    await alice!.prepareRoom('room1') // v1 + dystrybucja do Boba i Carol
    const old = await alice!.encrypt('room1', 'historia v1')
    server.members.room1 = ['alice', 'bob']
    await alice!.prepareRoom('room1') // rotacja do v2 i dystrybucja do Boba
    const bobV1 = server.rows.find((r) => r.user === 'bob' && r.version === 1)!
    bobV1.wrapped = Buffer.from('smieci'.repeat(30)).toString('base64')
    server.members.room1 = ['alice', 'bob', 'dave'] // Dave czeka na v1 i v2

    expect(await bob!.prepareRoom('room1')).toMatchObject({ state: 'ready', version: 2 })
    expect(
      server.rows.some((r) => r.user === 'bob' && r.version === 1),
      'zatruty v1 usunięty',
    ).toBe(false)
    expect(
      server.rows.some((r) => r.user === 'dave' && r.version === 2),
      'Dave dostał v2 od Boba',
    ).toBe(true)

    await alice!.prepareRoom('room1') // ponowne opakowanie v1 dla Boba
    expect(await bob!.decrypt('room1', { ...old, author: 'alice' })).toBe('historia v1')
  }, 20_000)

  it('odszyfrowanie z zatrutą kopią usuwa wiersz, żeby dystrybutor mógł go odtworzyć', async () => {
    const alice = mkClient(server, 'alice')
    const bob = mkClient(server, 'bob')
    for (const c of [alice, bob]) {
      await c.init()
      await c.setup()
    }
    await alice.prepareRoom('room1')
    const m = await alice.encrypt('room1', 'tekst')
    const bobRow = server.rows.find((r) => r.user === 'bob' && r.version === 1)!
    bobRow.wrapped = Buffer.from('smieci'.repeat(30)).toString('base64')

    await expect(bob.decrypt('room1', { ...m, author: 'alice' })).rejects.toBeInstanceOf(ChatCryptoError)
    expect(server.rows.some((r) => r.user === 'bob')).toBe(false)
    await alice.prepareRoom('room1')
    expect(await bob.decrypt('room1', { ...m, author: 'alice' })).toBe('tekst')
  })

  it('urządzenie ze starą tożsamością (reset na innym) nie usuwa poprawnych kopii', async () => {
    const alice = mkClient(server, 'alice')
    const bob = mkClient(server, 'bob')
    for (const c of [alice, bob]) {
      await c.init()
      await c.setup()
    }
    const bob2 = mkClient(server, 'bob')
    expect(await bob2.init()).toBe('needs_recovery')
    await bob2.resetIdentity()
    await alice.prepareRoom('room1') // v1 opakowane pod NOWY klucz Boba

    expect((await bob.prepareRoom('room1')).state).not.toBe('ready')
    expect(
      server.rows.some((r) => r.user === 'bob' && r.version === 1),
      'stare urządzenie nie kasuje kopii dla nowej tożsamości',
    ).toBe(true)
    expect(await bob2.prepareRoom('room1')).toMatchObject({ state: 'ready', version: 1 })
  })

  it('nowe urządzenie: needs_recovery, zły kod odrzucony, dobry kod odtwarza historię', async () => {
    const alice = mkClient(server, 'alice')
    const bob = mkClient(server, 'bob')
    await alice.init()
    await alice.setup()
    await bob.init()
    const { recoveryCode } = await bob.setup()
    await alice.prepareRoom('room1')
    await bob.prepareRoom('room1')
    const m = await alice.encrypt('room1', 'historia')

    const bob2 = new ChatE2ee({
      userId: 'bob',
      transport: server.transportFor('bob'),
      store: createMemoryKeyStore(),
    })
    expect(await bob2.init()).toBe('needs_recovery')
    await expect(bob2.recover('AAAAA-AAAAA-AAAAA-AAAAA')).rejects.toMatchObject({ code: 'bad_passphrase' })
    await bob2.recover(recoveryCode)
    expect((await bob2.prepareRoom('room1')).state).toBe('ready')
    expect(await bob2.decrypt('room1', { ...m, author: 'alice' })).toBe('historia')
  })

  it('reset tożsamości po utracie kodu: nowy klucz, stare kopie usunięte, dystrybutor opakowuje ponownie', async () => {
    const alice = mkClient(server, 'alice')
    const bob = mkClient(server, 'bob')
    for (const c of [alice, bob]) {
      await c.init()
      await c.setup()
    }
    await alice.prepareRoom('room1')
    await bob.prepareRoom('room1')

    const bob2 = new ChatE2ee({
      userId: 'bob',
      transport: server.transportFor('bob'),
      store: createMemoryKeyStore(),
    })
    expect(await bob2.init()).toBe('needs_recovery')
    const { recoveryCode } = await bob2.resetIdentity()
    expect(recoveryCode).toBeTruthy()
    expect((await bob2.prepareRoom('room1')).state).toBe('waiting')
    await alice.prepareRoom('room1')
    expect((await bob2.prepareRoom('room1')).state).toBe('ready')
    const m = await alice.encrypt('room1', 'po resecie')
    expect(await bob2.decrypt('room1', { ...m, author: 'alice' })).toBe('po resecie')
  })

  it('offline: szyfrowanie działa z kluczem z magazynu bez sieci', async () => {
    const alice = mkClient(server, 'alice')
    const bob = mkClient(server, 'bob')
    for (const c of [alice, bob]) {
      await c.init()
      await c.setup()
    }
    await alice.prepareRoom('room1')
    server.offline = true
    expect((await alice.prepareRoom('room1')).state).toBe('ready')
    const m = await alice.encrypt('room1', 'w terenie')
    server.offline = false
    await bob.prepareRoom('room1')
    expect(await bob.decrypt('room1', { ...m, author: 'alice' })).toBe('w terenie')
  })

  it('osoba spoza pokoju (np. superadmin bez przypisania) dostaje no_access, a nie „brak sieci"', async () => {
    const outsider = mkClient(server, 'zed')
    await outsider.init()
    await outsider.setup()
    expect(await outsider.prepareRoom('room1')).toMatchObject({ state: 'no_access', version: 0 })
  })

  // ADR-0117: 403 z wyjaśnieniem (wyłączony czat) nie jest brakiem sieci ani brakiem członkostwa.
  it('403 przy odczycie klucza publicznego leci do wołającego zamiast udawać brak sieci', async () => {
    const transport = server.transportFor('alice')
    transport.getPublicKey = async () => {
      throw new ApiError(
        'Brak uprawnień do tej operacji.',
        403,
        'forbidden',
        0,
        '',
        'Czat jest wyłączony w tej pielgrzymce.',
      )
    }
    const client = new ChatE2ee({ userId: 'alice', transport, store: createMemoryKeyStore() })

    await expect(client.init()).rejects.toMatchObject({ status: 403 })
  })

  it('403 z wyjaśnieniem przy synchronizacji kluczy pokoju leci do wołającego', async () => {
    const transport = server.transportFor('alice')
    transport.getRoomStatus = async () => {
      throw new ApiError(
        'Brak uprawnień do tej operacji.',
        403,
        'forbidden',
        0,
        '',
        'Czat jest wyłączony w tej pielgrzymce.',
      )
    }
    const client = new ChatE2ee({ userId: 'alice', transport, store: createMemoryKeyStore() })
    await client.init()
    await client.setup()
    // Po `setup` tożsamość jest gotowa, więc prepareRoom dochodzi do żądania statusu kluczy.
    await expect(client.prepareRoom('room1')).rejects.toMatchObject({ status: 403 })
  })

  it('wiadomość sprzed szyfrowania (keyVersion 0) zwraca jawne body', async () => {
    const alice = mkClient(server, 'alice')
    await alice.init()
    await alice.setup()
    expect(
      await alice.decrypt('room1', { ciphertext: '', iv: '', keyVersion: 0, author: 'x', body: 'jawna' }),
    ).toBe('jawna')
  })
})

describe('ChatE2ee: łańcuch odzysku (auto-odzysk OTP, passkey, wyłączenie)', () => {
  let server: FakeServer
  beforeEach(() => {
    server = new FakeServer()
    server.members.room1 = ['alice', 'bob']
  })

  /** Klucz pokoju v1 opakowany pod `publicKey` + zaszyfrowana wiadomość (dowód, że tożsamość działa). */
  const seedRoom = async (user: string, publicKey: string, text: string) => {
    const roomKey = await generateRoomKey()
    server.rows.push({
      room: 'room1',
      user,
      version: 1,
      wrapped: await wrapRoomKey(roomKey, publicKey, { room: 'room1', version: 1 }),
      root: true,
      by: 'alice',
    })
    return encryptMessage(roomKey, text, { room: 'room1', version: 1, author: 'alice' })
  }

  it('setup zapisuje kod odzyskiwania pod KEK serwera (auto-odzysk po OTP)', async () => {
    server.autoRecoveryEnabled = true
    const alice = mkClient(server, 'alice')
    await alice.init()
    const res = await alice.setup()
    expect(res.autoRecoverySealed).toBe(true)
    expect(server.sealedAuto.get('alice')).toBe(res.recoveryCode)
  })

  it('setup kończy się mimo niedostępnego auto-odzysku (brak KEK / 503)', async () => {
    const alice = mkClient(server, 'alice')
    await alice.init()
    const res = await alice.setup()
    expect(res.autoRecoverySealed).toBe(false)
    expect(server.pub.get('alice')).toBeTruthy()
    expect(server.backups.get('alice')).toBeTruthy()
  })

  it('init odzyskuje tożsamość przez auto-odzysk OTP bez wpisywania kodu', async () => {
    server.autoRecoveryEnabled = true
    const bob = mkClient(server, 'bob')
    await bob.init()
    await bob.setup()
    const m = await seedRoom('bob', server.pub.get('bob')!, 'po auto-odzysku')

    const bob2 = mkClient(server, 'bob')
    expect(await bob2.init()).toBe('ready')
    expect(await bob2.decrypt('room1', { ...m, keyVersion: 1, author: 'alice' })).toBe('po auto-odzysku')
  })

  it('init wraca do needs_recovery, gdy auto-odzysk nic nie zwraca', async () => {
    server.autoRecoveryEnabled = true
    const bob = mkClient(server, 'bob')
    await bob.init()
    await bob.setup()
    server.sealedAuto.clear()
    expect(await mkClient(server, 'bob').init()).toBe('needs_recovery')
  })

  it('init wraca do needs_recovery, gdy auto-odzysk zwraca zły kod', async () => {
    server.autoRecoveryEnabled = true
    const bob = mkClient(server, 'bob')
    await bob.init()
    await bob.setup()
    server.sealedAuto.set('bob', 'AAAAA-AAAAA-AAAAA-AAAAA')
    expect(await mkClient(server, 'bob').init()).toBe('needs_recovery')
  })

  it('recoverWithPrf odtwarza tożsamość z kopii passkey (zły PRF odrzucony)', async () => {
    const prf = crypto.getRandomValues(new Uint8Array(32))
    const fresh = await generateIdentity()
    server.pub.set('bob', fresh.publicKey)
    server.passkeys.set('bob', {
      passkeyBlob: await createPrfRecoveryBlob(fresh.privateKey, prf, 'bob'),
      credentialId: 'cred-1',
    })
    const m = await seedRoom('bob', fresh.publicKey, 'po passkey')

    const bob = mkClient(server, 'bob')
    await expect(bob.recoverWithPrf(crypto.getRandomValues(new Uint8Array(32)))).rejects.toMatchObject({
      code: 'bad_passphrase',
    })
    await bob.recoverWithPrf(prf)
    expect(await bob.decrypt('room1', { ...m, keyVersion: 1, author: 'alice' })).toBe('po passkey')
  })

  it('recoverWithPrf bez kopii passkey -> unsupported', async () => {
    await expect(
      mkClient(server, 'bob').recoverWithPrf(crypto.getRandomValues(new Uint8Array(32))),
    ).rejects.toMatchObject({ code: 'unsupported' })
  })

  it('recover odrzuca klucz, który nie pasuje do klucza publicznego serwera (nic nie zapisuje)', async () => {
    const bob = mkClient(server, 'bob')
    await bob.init()
    const { recoveryCode } = await bob.setup()
    const store = createMemoryKeyStore()
    const bob2 = new ChatE2ee({ userId: 'bob', transport: server.transportFor('bob'), store })
    // Reset tożsamości na innym urządzeniu: serwer ma już inny klucz publiczny.
    server.pub.set('bob', (await generateIdentity()).publicKey)

    await expect(bob2.recover(recoveryCode)).rejects.toMatchObject({ code: 'invalid_key' })
    expect(await store.getIdentity('bob')).toBeNull()
  })

  it('init wraca do needs_recovery, gdy auto-odzysk zwraca klucz niepasujący do serwera', async () => {
    server.autoRecoveryEnabled = true
    const bob = mkClient(server, 'bob')
    await bob.init()
    await bob.setup()
    server.pub.set('bob', (await generateIdentity()).publicKey)
    const store = createMemoryKeyStore()
    const bob2 = new ChatE2ee({ userId: 'bob', transport: server.transportFor('bob'), store })

    expect(await bob2.init()).toBe('needs_recovery')
    expect(await store.getIdentity('bob')).toBeNull()
  })

  it('recoverWithPrf odrzuca klucz, który nie pasuje do klucza publicznego serwera', async () => {
    const prf = crypto.getRandomValues(new Uint8Array(32))
    const fresh = await generateIdentity()
    server.pub.set('bob', fresh.publicKey)
    server.passkeys.set('bob', {
      passkeyBlob: await createPrfRecoveryBlob(fresh.privateKey, prf, 'bob'),
      credentialId: 'cred-1',
    })
    const store = createMemoryKeyStore()
    const bob = new ChatE2ee({ userId: 'bob', transport: server.transportFor('bob'), store })
    server.pub.set('bob', (await generateIdentity()).publicKey)

    await expect(bob.recoverWithPrf(prf)).rejects.toMatchObject({ code: 'invalid_key' })
    expect(await store.getIdentity('bob')).toBeNull()
  })

  it('disableAutoRecovery usuwa zapisany kod, a getBackupStatus pokazuje stan', async () => {
    server.autoRecoveryEnabled = true
    const alice = mkClient(server, 'alice')
    await alice.init()
    await alice.setup()
    expect(await alice.getBackupStatus()).toEqual({
      hasBackup: true,
      autoRecoveryEnabled: true,
      hasPasskey: false,
    })
    await alice.disableAutoRecovery()
    expect(server.sealedAuto.has('alice')).toBe(false)
    expect((await alice.getBackupStatus()).autoRecoveryEnabled).toBe(false)
  })
})

describe('ChatE2ee: lokalny zaszyfrowany kod awaryjny', () => {
  let server: FakeServer
  beforeEach(() => {
    server = new FakeServer()
    server.members.room1 = ['alice', 'bob']
  })

  /** Dowód, że magazyn nie trzyma kodu jawnie: tylko zaszyfrowany szyfrogram i nonce. */
  const expectNoPlaintext = async (store: KeyStore, user: string, code: string): Promise<void> => {
    const secret = await store.getRecoverySecret!(user)
    expect(secret).not.toBeNull()
    expect(new TextDecoder().decode(secret!.ct)).not.toContain(code)
    expect(new TextDecoder().decode(secret!.iv)).not.toContain(code)
    expect(Object.values(secret!)).not.toContain(code)
  }

  it('setup zapisuje kod zaszyfrowany lokalnie; exportEmergencyCode zwraca ten sam kod', async () => {
    const store = createMemoryKeyStore()
    const alice = new ChatE2ee({ userId: 'alice', transport: server.transportFor('alice'), store })
    await alice.init()
    const { recoveryCode } = await alice.setup()
    expect(recoveryCode.replace(/-/g, '')).toHaveLength(20)
    expect(await alice.exportEmergencyCode()).toBe(recoveryCode)
    await expectNoPlaintext(store, 'alice', recoveryCode)

    await store.clear('alice')
    expect(await store.getRecoverySecret!('alice')).toBeNull()
    expect(await alice.exportEmergencyCode()).toBeNull()
  })

  it('recover zapisuje kod zaszyfrowany lokalnie; exportEmergencyCode zwraca ten sam kod', async () => {
    const bob = mkClient(server, 'bob')
    await bob.init()
    const { recoveryCode } = await bob.setup()

    const store = createMemoryKeyStore()
    const bob2 = new ChatE2ee({ userId: 'bob', transport: server.transportFor('bob'), store })
    await bob2.recover(recoveryCode)
    expect(await bob2.exportEmergencyCode()).toBe(recoveryCode)
    await expectNoPlaintext(store, 'bob', recoveryCode)
  })

  it('starsze urządzenie bez lokalnej kopii kodu zwraca null', async () => {
    const bob = mkClient(server, 'bob')
    await bob.init()
    await bob.setup()
    const older = new ChatE2ee({
      userId: 'bob',
      transport: server.transportFor('bob'),
      store: createMemoryKeyStore(),
    })
    expect(await older.exportEmergencyCode()).toBeNull()
  })
})
