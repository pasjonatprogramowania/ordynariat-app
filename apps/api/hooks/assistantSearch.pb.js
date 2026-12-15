// Część 4 ADR-0064: proxy wyszukiwania w sieci. Host docelowy jest stały
// (html.duckduckgo.com), więc endpoint nie jest otwartym proxy (bez SSRF).
// Wymaga zalogowania, limit 20 zapytań/godzinę, cache 10 min, timeout 3 s.
// Zapytania nie trafiają do bazy ani do logów.
console.log('HOOKLOAD assistantSearch.pb.js')

routerAdd('GET', '/api/ordynariat/assistant/search', (e) => {
  const groupFeatures = require(`${__hooks}/lib/groupFeatures.js`)
  if (groupFeatures.isFeatureBlocked($app, e.auth, 'asystent'))
    throw new ForbiddenError(groupFeatures.DENIED_MESSAGE)
  var deny = function (status, code) {
    try {
      e.response.header().set('Cache-Control', 'no-store')
    } catch (err) {}
    return e.json(status, { error: code, results: [] })
  }
  try {
    var lib = require(__hooks + '/lib/assistantSearch.js')
    var info = {}
    var auth = null
    try {
      info = e.requestInfo() || {}
      auth = e.auth || info.auth || null
    } catch (err) {
      auth = null
    }
    if (!auth) return deny(401, 'assistant.authRequired')

    var raw = ''
    try {
      raw = String(e.request.url.query().get('q') || '')
    } catch (err) {
      raw = String((info.query && info.query.q) || '')
    }
    var query = lib.normalizeQuery(raw)
    if (!query) return deny(400, 'assistant.badQuery')

    var userId = ''
    try {
      userId = String(auth.id)
    } catch (err) {
      userId = ''
    }
    if (!userId) return deny(401, 'assistant.authRequired')
    if (!lib.take(userId)) return deny(429, 'assistant.rateLimited')

    var cached = lib.cacheGet(query.toLowerCase())
    if (cached) return e.json(200, { results: cached })

    var html = ''
    try {
      var res = $http.send({
        url: 'https://html.duckduckgo.com/html/?kl=pl-pl&q=' + encodeURIComponent(query),
        method: 'GET',
        timeout: 3,
        headers: {
          // Pełny UA przeglądarki: bez niego DuckDuckGo odpowiada 202 i pustą stroną.
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': 'pl-PL,pl;q=0.9',
        },
      })
      if (!res || res.statusCode !== 200) return deny(502, 'assistant.searchFailed')
      html = lib.bytesToUtf8(res.body)
    } catch (err) {
      return deny(502, 'assistant.searchFailed')
    }

    var results = lib.parseResults(html)
    lib.cacheSet(query.toLowerCase(), results)
    return e.json(200, { results: results })
  } catch (err) {
    return deny(502, 'assistant.searchFailed')
  }
})
