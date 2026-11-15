// Konta demo (wyłącznie development): stałe adresy i wspólny kod.
// Czysty CommonJS: ten sam plik ładuje JSVM PocketBase
// (require(__hooks + "/lib/demo-accounts.js")) i testy Node.
'use strict'

var DEMO_ACCOUNTS = {
  'demo@user.pl': 'user',
  'demo@admin.pl': 'admin',
  'demo@opiekun.pl': 'opiekun',
}

var DEMO_CODE = '12345'

function normalizeEmail(raw) {
  var value = raw === null || raw === undefined ? '' : String(raw)
  return value.trim().toLowerCase()
}

function isDemoEmail(raw) {
  return Object.prototype.hasOwnProperty.call(DEMO_ACCOUNTS, normalizeEmail(raw))
}

function roleForDemoEmail(raw) {
  var email = normalizeEmail(raw)
  return Object.prototype.hasOwnProperty.call(DEMO_ACCOUNTS, email) ? DEMO_ACCOUNTS[email] : null
}

function isDemoCode(raw) {
  var value = raw === null || raw === undefined ? '' : String(raw).trim()
  return value === DEMO_CODE
}

module.exports = {
  DEMO_ACCOUNTS: DEMO_ACCOUNTS,
  DEMO_CODE: DEMO_CODE,
  normalizeEmail: normalizeEmail,
  isDemoEmail: isDemoEmail,
  roleForDemoEmail: roleForDemoEmail,
  isDemoCode: isDemoCode,
}
