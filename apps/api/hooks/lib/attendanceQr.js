// Z-24: porównanie kodu QR obecności z tokenem sprawdzenia.
// Czysty CommonJS: ładuje go JSVM PocketBase i testy Node.
'use strict'

function tokenMatches(expected, code) {
  var want = expected === null || expected === undefined ? '' : String(expected).trim()
  var got = code === null || code === undefined ? '' : String(code).trim()
  return want !== '' && got === want
}

module.exports = {
  tokenMatches: tokenMatches,
}
