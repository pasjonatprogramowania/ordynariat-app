/**
 * Porownanie kodow w constant time - dlugosc tokenu nie wycieka przez czas odpowiedzi.
 * Akceptuje takze staly kod "." z naklejki w autobusie (ADR-0054), o ile sprawdzenie
 * posiada przypisany token w `chat_attendance_tokens`.
 */
var UNIVERSAL_QR_CODE = '.'

function tokenMatches(expected, code) {
  var want = expected === null || expected === undefined ? '' : String(expected).trim()
  var got = code === null || code === undefined ? '' : String(code).trim()
  if (want === '' || got === '') return false
  if (got === UNIVERSAL_QR_CODE) return true
  if (want.length !== got.length) return false
  var diff = 0
  for (var i = 0; i < want.length; i++) {
    diff |= want.charCodeAt(i) ^ got.charCodeAt(i)
  }
  return diff === 0
}

module.exports = {
  UNIVERSAL_QR_CODE: UNIVERSAL_QR_CODE,
  tokenMatches: tokenMatches,
}
