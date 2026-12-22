// Issue #660 / ADR-0119: rozwiązywanie i stosowanie ustawień SMTP.
// Ten sam plik ładuje JSVM PocketBase (require(__hooks + '/lib/...')) i testy Node.
'use strict'

function readEnv(getenv, name) {
  var raw = typeof getenv === 'function' ? getenv(name) : undefined
  return raw === null || raw === undefined ? '' : String(raw)
}

function resolveSmtpEnv(getenv) {
  var host = readEnv(getenv, 'SMTP_HOST').trim()
  var port = parseInt(readEnv(getenv, 'SMTP_PORT').trim(), 10) || 587
  var rawTls = readEnv(getenv, 'SMTP_TLS').trim().toLowerCase()
  var tls
  if (rawTls === 'true') tls = true
  else if (rawTls === 'false') tls = false
  else tls = port === 465
  return {
    host: host,
    port: port,
    username: readEnv(getenv, 'SMTP_USERNAME'),
    password: readEnv(getenv, 'SMTP_PASSWORD'),
    tls: tls,
  }
}

// Ostrzeżenia konfiguracji SMTP (bez wartości sekretów, krótkie teksty po polsku).
// Pusta tablica = brak uwag.
function smtpWarnings(desired) {
  var warnings = []
  var host = String(desired.host || '')
    .trim()
    .toLowerCase()
  if (!host) return warnings
  if (desired.tls === true && desired.port === 587) {
    warnings.push(
      'SMTP_TLS=true na porcie 587: TLS od początku na porcie STARTTLS — wiadomości nie wyjdą. Zostaw SMTP_TLS puste.',
    )
  }
  // Nazwa jednoczęściowa (bez kropki i dwukropka) to nazwa usługi Dockera, np. mailpit.
  var localHost =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]' ||
    (host.indexOf('.') < 0 && host.indexOf(':') < 0)
  if (!desired.username && !desired.password && !localHost) {
    warnings.push(
      'Brak SMTP_USERNAME i SMTP_PASSWORD dla zdalnego serwera SMTP — kody OTP mogą wyjść bez szyfrowania.',
    )
  }
  return warnings
}

// Zwraca true i zapisuje wszystkie pola SMTP, gdy cokolwiek się różni (także samo
// hasło); przy identycznych ustawieniach nic nie zapisuje i zwraca false.
// Puste hasło przy ustawionej nazwie użytkownika (compose: ${SMTP_PASSWORD:-})
// nie kasuje hasła zapisanego w panelu - ale tylko dla tego samego serwera i konta,
// żeby hasło jednego dostawcy nie zostało wysłane do drugiego.
function applySmtpSettings(smtp, desired) {
  var sameAccount = smtp.host === desired.host && smtp.username === desired.username
  var keepStored = desired.username && !desired.password && sameAccount
  var password = keepStored ? smtp.password : desired.password
  if (
    smtp.enabled === true &&
    smtp.host === desired.host &&
    smtp.port === desired.port &&
    smtp.username === desired.username &&
    smtp.password === password &&
    smtp.tls === desired.tls
  ) {
    return false
  }
  smtp.enabled = true
  smtp.host = desired.host
  smtp.port = desired.port
  smtp.username = desired.username
  smtp.password = password
  smtp.tls = desired.tls
  return true
}

module.exports = {
  resolveSmtpEnv: resolveSmtpEnv,
  smtpWarnings: smtpWarnings,
  applySmtpSettings: applySmtpSettings,
}
