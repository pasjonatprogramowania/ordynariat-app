// Issue #660 / ADR-0119: testy rozwiązywania i stosowania ustawień SMTP (bez Dockera).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const smtpSettings = require('../hooks/lib/smtpSettings.js')

const { resolveSmtpEnv, applySmtpSettings, smtpWarnings } = smtpSettings

function env(values) {
  return (name) => (Object.prototype.hasOwnProperty.call(values, name) ? values[name] : undefined)
}

test('SMTP_TLS=true włącza TLS', () => {
  const result = resolveSmtpEnv(env({ SMTP_HOST: ' smtp.sadasend.com ', SMTP_TLS: 'true' }))
  assert.equal(result.tls, true)
  assert.equal(result.host, 'smtp.sadasend.com')
  assert.equal(result.port, 587)
})

test('SMTP_TLS=false wyłącza szyfrowanie od początku (STARTTLS)', () => {
  const result = resolveSmtpEnv(env({ SMTP_HOST: 'smtp.sadasend.com', SMTP_TLS: 'false' }))
  assert.equal(result.tls, false)
})

test('SMTP_TLS jest porównywane bez wielkości liter i z przycięciem spacji', () => {
  assert.equal(resolveSmtpEnv(env({ SMTP_TLS: ' FALSE ' })).tls, false)
  assert.equal(resolveSmtpEnv(env({ SMTP_TLS: ' True ' })).tls, true)
})

test('puste SMTP_TLS wybiera tryb po porcie: 587 → false, 465 → true', () => {
  assert.equal(resolveSmtpEnv(env({ SMTP_PORT: '587', SMTP_TLS: '' })).tls, false)
  assert.equal(resolveSmtpEnv(env({ SMTP_PORT: '465', SMTP_TLS: '' })).tls, true)
  assert.equal(resolveSmtpEnv(env({ SMTP_PORT: '465' })).tls, true)
  assert.equal(resolveSmtpEnv(env({ SMTP_TLS: '   ' })).tls, false)
})

test('nierozpoznana wartość SMTP_TLS wybiera tryb po porcie', () => {
  assert.equal(resolveSmtpEnv(env({ SMTP_PORT: '465', SMTP_TLS: 'starttls' })).tls, true)
  assert.equal(resolveSmtpEnv(env({ SMTP_PORT: '587', SMTP_TLS: 'starttls' })).tls, false)
})

test('brak SMTP_PORT i nierozsądna wartość dają domyślne 587', () => {
  assert.equal(resolveSmtpEnv(env({})).port, 587)
  assert.equal(resolveSmtpEnv(env({ SMTP_PORT: 'abc' })).port, 587)
})

test('resolveSmtpEnv czyta host, nazwę użytkownika i hasło', () => {
  const result = resolveSmtpEnv(
    env({
      SMTP_HOST: '  smtp-relay.brevo.com  ',
      SMTP_PORT: '587',
      SMTP_TLS: 'false',
      SMTP_USERNAME: 'konto@example.com',
      SMTP_PASSWORD: 'example-secret',
    }),
  )
  assert.deepEqual(result, {
    host: 'smtp-relay.brevo.com',
    port: 587,
    username: 'konto@example.com',
    password: 'example-secret',
    tls: false,
  })
})

test('sama zmiana hasła jest wykrywana i zapisuje całe ustawienia SMTP', () => {
  const smtp = {
    enabled: true,
    host: 'smtp.sadasend.com',
    port: 587,
    username: 'konto@example.com',
    password: 'stare-haslo',
    tls: false,
  }
  const changed = applySmtpSettings(smtp, {
    host: 'smtp.sadasend.com',
    port: 587,
    username: 'konto@example.com',
    password: 'example-secret',
    tls: false,
  })
  assert.equal(changed, true)
  assert.deepEqual(smtp, {
    enabled: true,
    host: 'smtp.sadasend.com',
    port: 587,
    username: 'konto@example.com',
    password: 'example-secret',
    tls: false,
  })
})

test('puste SMTP_PASSWORD przy ustawionej nazwie użytkownika zachowuje hasło z panelu', () => {
  const smtp = {
    enabled: true,
    host: 'smtp.sadasend.com',
    port: 587,
    username: 'konto@example.com',
    password: 'haslo-z-panelu',
    tls: false,
  }
  const changed = applySmtpSettings(smtp, {
    host: 'smtp.sadasend.com',
    port: 587,
    username: 'konto@example.com',
    password: '',
    tls: false,
  })
  assert.equal(changed, false)
  assert.equal(smtp.password, 'haslo-z-panelu')
})

test('puste SMTP_PASSWORD zachowuje hasło przy zmianie samego TLS lub portu', () => {
  const smtp = {
    enabled: true,
    host: 'smtp.sadasend.com',
    port: 587,
    username: 'konto@example.com',
    password: 'haslo-z-panelu',
    tls: true,
  }
  const changed = applySmtpSettings(smtp, { ...smtp, enabled: undefined, password: '', tls: false })
  assert.equal(changed, true)
  assert.equal(smtp.tls, false)
  assert.equal(smtp.password, 'haslo-z-panelu')
})

test('hasło z panelu nie trafia do innego konta', () => {
  const smtp = {
    enabled: true,
    host: 'smtp.sadasend.com',
    port: 587,
    username: 'konto@example.com',
    password: 'haslo-z-panelu',
    tls: false,
  }
  assert.equal(applySmtpSettings(smtp, { ...smtp, username: 'inne@example.com', password: '' }), true)
  assert.equal(smtp.username, 'inne@example.com')
  assert.equal(smtp.password, '')
})

test('hasło z panelu nie trafia do innego serwera SMTP', () => {
  const smtp = {
    enabled: true,
    host: 'smtp.sadasend.com',
    port: 587,
    username: 'konto@example.com',
    password: 'haslo-z-panelu',
    tls: false,
  }
  const changed = applySmtpSettings(smtp, {
    host: 'smtp-relay.brevo.com',
    port: 587,
    username: 'konto@example.com',
    password: '',
    tls: false,
  })
  assert.equal(changed, true)
  assert.equal(smtp.host, 'smtp-relay.brevo.com')
  assert.equal(smtp.password, '')
})

test('pusta nazwa użytkownika i hasło są dozwolone dla skrzynek testowych', () => {
  const smtp = {
    enabled: true,
    host: 'mailpit',
    port: 1025,
    username: '',
    password: '',
    tls: false,
  }
  const changed = applySmtpSettings(smtp, {
    host: 'mailpit',
    port: 1025,
    username: '',
    password: '',
    tls: false,
  })
  assert.equal(changed, false)
})

test('identyczne ustawienia zwracają false i niczego nie zapisują', () => {
  const current = {
    enabled: true,
    host: 'smtp.sadasend.com',
    port: 587,
    username: 'konto@example.com',
    password: 'example-secret',
    tls: false,
  }
  let writes = 0
  const smtp = new Proxy(current, {
    set(target, prop, value) {
      writes++
      target[prop] = value
      return true
    },
  })
  const changed = applySmtpSettings(smtp, {
    host: 'smtp.sadasend.com',
    port: 587,
    username: 'konto@example.com',
    password: 'example-secret',
    tls: false,
  })
  assert.equal(changed, false)
  assert.equal(writes, 0)
})

test('wyłączone SMTP włącza się i zapisuje ustawienia', () => {
  const smtp = {
    enabled: false,
    host: 'smtp.sadasend.com',
    port: 587,
    username: 'konto@example.com',
    password: 'example-secret',
    tls: false,
  }
  const changed = applySmtpSettings(smtp, {
    host: 'smtp.sadasend.com',
    port: 587,
    username: 'konto@example.com',
    password: 'example-secret',
    tls: false,
  })
  assert.equal(changed, true)
  assert.equal(smtp.enabled, true)
})

test('zmiana trybu TLS jest wykrywana', () => {
  const smtp = {
    enabled: true,
    host: 'smtp.sadasend.com',
    port: 587,
    username: 'konto@example.com',
    password: 'example-secret',
    tls: true,
  }
  const changed = applySmtpSettings(smtp, {
    host: 'smtp.sadasend.com',
    port: 587,
    username: 'konto@example.com',
    password: 'example-secret',
    tls: false,
  })
  assert.equal(changed, true)
  assert.equal(smtp.tls, false)
})

test('SMTP_TLS=true na porcie 587 ostrzega o TLS od początku na porcie STARTTLS', () => {
  const warnings = smtpWarnings({
    host: 'smtp.sadasend.com',
    port: 587,
    username: 'konto@example.com',
    password: 'example-secret',
    tls: true,
  })
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /SMTP_TLS/)
  assert.match(warnings[0], /587/)
  assert.ok(!warnings[0].includes('smtp.sadasend.com'))
  assert.ok(!warnings[0].includes('example-secret'))
})

test('brak uwierzytelnienia dla zdalnego hosta ostrzega o wysyłce bez szyfrowania', () => {
  const warnings = smtpWarnings({
    host: 'smtp-relay.brevo.com',
    port: 587,
    username: '',
    password: '',
    tls: false,
  })
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /SMTP_USERNAME/)
  assert.match(warnings[0], /SMTP_PASSWORD/)
  assert.ok(!warnings[0].includes('smtp-relay.brevo.com'))
})

test('brak uwierzytelnienia przy lokalnym hoście nie ostrzega', () => {
  for (const host of ['localhost', '127.0.0.1', '::1', 'mailpit']) {
    assert.deepEqual(smtpWarnings({ host, port: 1025, username: '', password: '', tls: false }), [])
  }
})

test('poprawna konfiguracja nie daje ostrzeżeń', () => {
  assert.deepEqual(
    smtpWarnings({
      host: 'smtp-relay.brevo.com',
      port: 587,
      username: 'konto@example.com',
      password: 'example-secret',
      tls: false,
    }),
    [],
  )
})

test('oba ostrzeżenia występują naraz', () => {
  const warnings = smtpWarnings({
    host: 'poczta.example.org',
    port: 587,
    username: '',
    password: '',
    tls: true,
  })
  assert.equal(warnings.length, 2)
})

test('brak SMTP_HOST nie daje ostrzeżeń', () => {
  assert.deepEqual(smtpWarnings({ host: '', port: 587, username: '', password: '', tls: true }), [])
})
