// Część 4 ADR-0064: wyszukiwanie w sieci przez stały host DuckDuckGo.
// Moduł bez stanu poza pamięcią procesu (cache i limit); testy w apps/api/tests.
var MAX_QUERY_LENGTH = 200
var MAX_RESULTS = 5
var CACHE_TTL_MS = 10 * 60 * 1000
var RATE_LIMIT = 20
var RATE_WINDOW_MS = 60 * 60 * 1000
var MAX_CACHE_ENTRIES = 200

var ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

function decodeEntities(value) {
  return String(value).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, function (all, code) {
    if (code.charAt(0) === '#') {
      var hex = code.charAt(1) === 'x' || code.charAt(1) === 'X'
      var n = parseInt(code.slice(hex ? 2 : 1), hex ? 16 : 10)
      return isNaN(n) ? all : String.fromCharCode(n)
    }
    return ENTITIES[code.toLowerCase()] !== undefined ? ENTITIES[code.toLowerCase()] : all
  })
}

function stripTags(value) {
  return decodeEntities(String(value).replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
}

function queryParam(url, name) {
  var at = url.indexOf('?')
  if (at < 0) return ''
  var parts = url.slice(at + 1).split('&')
  for (var i = 0; i < parts.length; i++) {
    var eq = parts[i].indexOf('=')
    if (eq < 0) continue
    var key = parts[i].slice(0, eq)
    try {
      key = decodeURIComponent(key)
    } catch (err) {}
    if (key !== name) continue
    try {
      return decodeURIComponent(parts[i].slice(eq + 1).replace(/\+/g, ' '))
    } catch (err) {
      return ''
    }
  }
  return ''
}

/**
 * Adres wyniku: tylko http/https. Redirect DuckDuckGo (`/l/?uddg=`) rozwiązujemy,
 * bo inaczej model dostawałby adres pośrednika; adres bez poprawnego celu odrzucamy.
 */
function resultUrl(href) {
  var url = decodeEntities(String(href || '')).trim()
  if (url.indexOf('//') === 0) url = 'https:' + url
  if (url.indexOf('/l/?') === 0) url = 'https://duckduckgo.com' + url
  if (url.indexOf('https://duckduckgo.com/l/?') === 0 || url.indexOf('http://duckduckgo.com/l/?') === 0) {
    url = queryParam(url, 'uddg')
  }
  if (!/^https?:\/\/[^\s]+$/i.test(url)) return ''
  return url
}

function resultBlocks(html) {
  return String(html).split('class="result results_links').slice(1)
}

function firstMatch(block, re) {
  var m = re.exec(block)
  return m ? m : null
}

/** Parsuje HTML DuckDuckGo (bez oficjalnego API, ADR-0064 pkt 3). Zmiana formatu = pusta lista. */
function parseResults(html) {
  var blocks = resultBlocks(html)
  var results = []
  for (var i = 0; i < blocks.length && results.length < MAX_RESULTS; i++) {
    var block = blocks[i]
    var anchor = firstMatch(block, /<a[^>]*class="result__a"[^>]*>([\s\S]*?)<\/a\s*>/i)
    var href = firstMatch(block, /<a[^>]*class="result__a"[^>]*href="([^"]*)"/i)
    if (!anchor || !href) continue
    var url = resultUrl(href[1])
    var title = stripTags(anchor[1])
    if (!url || !title) continue
    var snippet = firstMatch(block, /class="result__snippet"[^>]*>([\s\S]*?)<\/a\s*>/i)
    results.push({ title: title, url: url, snippet: snippet ? stripTags(snippet[1]) : '' })
  }
  return results
}

function cleanControls(value) {
  var out = ''
  for (var i = 0; i < value.length; i++) {
    var code = value.charCodeAt(i)
    out += code < 32 || code === 127 ? ' ' : value.charAt(i)
  }
  return out
}

function normalizeQuery(raw) {
  var query = cleanControls(String(raw === null || raw === undefined ? '' : raw))
    .replace(/\s+/g, ' ')
    .trim()
  if (!query) return ''
  return query.slice(0, MAX_QUERY_LENGTH)
}

/** Cache i limit żyją w pamięci procesu; reset tylko dla testów. */
function createCache(now, ttlMs) {
  var entries = {}
  var order = []
  return {
    get: function (key) {
      var hit = entries[key]
      if (!hit) return null
      if (now() - hit.at > (ttlMs || CACHE_TTL_MS)) {
        delete entries[key]
        return null
      }
      return hit.results
    },
    set: function (key, results) {
      if (!entries[key]) order.push(key)
      entries[key] = { at: now(), results: results }
      while (order.length > MAX_CACHE_ENTRIES) {
        var oldest = order.shift()
        delete entries[oldest]
      }
    },
    size: function () {
      return order.length
    },
  }
}

function createRateLimiter(now, limit, windowMs) {
  var hits = {}
  return {
    /** true = żądanie dozwolone; przekroczenie nie zapisuje kolejnego znacznika. */
    take: function (userId) {
      var id = String(userId)
      var at = now()
      var list = hits[id] || []
      var fresh = []
      for (var i = 0; i < list.length; i++) {
        if (at - list[i] < (windowMs || RATE_WINDOW_MS)) fresh.push(list[i])
      }
      if (fresh.length >= (limit || RATE_LIMIT)) {
        hits[id] = fresh
        return false
      }
      fresh.push(at)
      hits[id] = fresh
      return true
    },
    reset: function () {
      hits = {}
    },
  }
}

/** Bajty odpowiedzi `$http.send` → tekst UTF-8 (goja nie ma TextDecoder). */
function bytesToUtf8(bytes) {
  if (typeof bytes === 'string') return bytes
  if (!bytes || typeof bytes.length !== 'number') return ''
  var out = ''
  var i = 0
  while (i < bytes.length) {
    var b = bytes[i++] & 0xff
    if (b < 0x80) {
      out += String.fromCharCode(b)
    } else if (b < 0xe0) {
      out += String.fromCharCode(((b & 0x1f) << 6) | (bytes[i++] & 0x3f))
    } else if (b < 0xf0) {
      out += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f))
    } else {
      var cp =
        ((b & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f)
      cp -= 0x10000
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff))
    }
  }
  return out
}

var cache = createCache(function () {
  return Date.now()
})
var limiter = createRateLimiter(function () {
  return Date.now()
})

module.exports = {
  MAX_QUERY_LENGTH: MAX_QUERY_LENGTH,
  MAX_RESULTS: MAX_RESULTS,
  CACHE_TTL_MS: CACHE_TTL_MS,
  RATE_LIMIT: RATE_LIMIT,
  RATE_WINDOW_MS: RATE_WINDOW_MS,
  parseResults: parseResults,
  normalizeQuery: normalizeQuery,
  resultUrl: resultUrl,
  createCache: createCache,
  createRateLimiter: createRateLimiter,
  bytesToUtf8: bytesToUtf8,
  take: limiter.take,
  cacheGet: cache.get,
  cacheSet: cache.set,
}
