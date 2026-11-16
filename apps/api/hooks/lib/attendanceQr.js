/**
 * Porownanie kodow w constant time - dlugosc tokenu nie wycieka przez czas odpowiedzi.
 */
function tokenMatches(expected, code) {
  var want = expected === null || expected === undefined ? '' : String(expected).trim()
  var got = code === null || code === undefined ? '' : String(code).trim()
  if (want === '' || want.length !== got.length) return false
  var diff = 0
  for (var i = 0; i < want.length; i++) {
    diff |= want.charCodeAt(i) ^ got.charCodeAt(i)
  }
  return diff === 0
}

module.exports = {
  tokenMatches: tokenMatches,
}
