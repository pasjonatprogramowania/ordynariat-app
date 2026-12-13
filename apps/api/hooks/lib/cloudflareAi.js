'use strict'

// ADR-0080: czysta logika proxy Cloudflare Workers AI dla hooka JSVM PocketBase i testów Node.
// Zero zależności zewnętrznych, zero logowania promptów i sekretów.

var DEFAULT_API_BASE = 'https://api.cloudflare.com/client/v4'
var DEFAULT_MODELS = {
  chat: '@cf/google/gemma-4-26b-a4b-it',
  chatFallback: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
  stt: '@cf/openai/whisper-large-v3-turbo',
  mt: '@cf/meta/m2m100-1.2b',
  ocr: '@cf/google/gemma-4-26b-a4b-it',
  ocrFallback: '@cf/google/gemma-4-26b-a4b-it',
}

var RATE_LIMIT = 60
var RATE_WINDOW_MS = 60 * 60 * 1000
var MAX_RATE_USERS = 2000
var rateBuckets = {}

function trimStr(value, maxLen) {
  if (value === null || value === undefined) return ''
  var s = String(value).trim()
  if (typeof maxLen === 'number' && maxLen > 0 && s.length > maxLen) {
    return s.slice(0, maxLen)
  }
  return s
}

function maskToken(token) {
  var raw = trimStr(token, 500)
  if (!raw) return ''
  if (raw.length <= 8) return '****'
  var prefix = raw.indexOf('cf_') === 0 ? 'cf_' : ''
  return prefix + '****' + raw.slice(-4)
}

function isAdminUser(auth) {
  if (!auth) return false
  var role = ''
  var isSuper = false
  try {
    if (typeof auth.get === 'function') {
      role = String(auth.get('role') || '')
      isSuper = auth.get('is_superadmin') === true
    } else {
      role = String(auth.role || '')
      isSuper = auth.is_superadmin === true
    }
  } catch (_e) {
    return false
  }
  return isSuper || role === 'admin'
}

function isValidModelName(name) {
  if (!name) return true
  if (name.length > 200) return false
  if (/^https?:\/\//i.test(name) || /\s/.test(name)) return false
  return /^@cf\/[a-z0-9._-]+\/[a-z0-9._-]+$/i.test(name)
}

function isValidAccountId(accountId) {
  if (!accountId) return true
  return /^[a-z0-9_-]{8,128}$/i.test(accountId)
}

function validateAdminConfigInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'cloudflare.badPayload' }
  }
  var accountId = trimStr(body.accountId, 128)
  if (!isValidAccountId(accountId)) {
    return { ok: false, error: 'cloudflare.badAccountId' }
  }
  var apiToken = trimStr(body.apiToken, 500)
  var clearToken = body.clearToken === true
  var enabled = body.enabled === true
  var chatModel = trimStr(body.chatModel, 200) || DEFAULT_MODELS.chat
  var chatFallbackModel = trimStr(body.chatFallbackModel, 200) || DEFAULT_MODELS.chatFallback
  var sttModel = trimStr(body.sttModel, 200) || DEFAULT_MODELS.stt
  var ocrModel = trimStr(body.ocrModel, 200) || DEFAULT_MODELS.ocr
  var models = [chatModel, chatFallbackModel, sttModel, ocrModel]
  for (var i = 0; i < models.length; i++) {
    if (!isValidModelName(models[i])) {
      return { ok: false, error: 'cloudflare.badModel' }
    }
  }
  return {
    ok: true,
    value: {
      enabled: enabled,
      accountId: accountId,
      apiToken: apiToken,
      clearToken: clearToken,
      chatModel: chatModel,
      chatFallbackModel: chatFallbackModel,
      sttModel: sttModel,
      ocrModel: ocrModel,
    },
  }
}

function sanitizeChatMessages(messages, maxHistory) {
  if (!Array.isArray(messages)) return []
  var limit = typeof maxHistory === 'number' && maxHistory > 0 ? maxHistory : 6
  var system = null
  var rest = []
  for (var i = 0; i < messages.length; i++) {
    var msg = messages[i]
    if (!msg || typeof msg !== 'object') continue
    var role = trimStr(msg.role, 20)
    if (role !== 'system' && role !== 'user' && role !== 'assistant') continue
    var content = trimStr(msg.content, 8000)
    if (!content) continue
    if (role === 'system') {
      if (!system) system = { role: 'system', content: content }
    } else {
      rest.push({ role: role, content: content })
    }
  }
  var sliced = rest.length > limit ? rest.slice(rest.length - limit) : rest
  return system ? [system].concat(sliced) : sliced
}

function clampMaxTokens(value) {
  var n = typeof value === 'number' ? value : parseInt(String(value || ''), 10)
  if (!isFinite(n) || isNaN(n)) return 512
  if (n < 64) return 64
  if (n > 1024) return 1024
  return Math.floor(n)
}

function validateTranscribeInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'cloudflare.badPayload' }
  }
  var audioBase64 = trimStr(body.audioBase64, 6 * 1024 * 1024)
  if (!audioBase64 || !/^[A-Za-z0-9+/=\r\n]+$/.test(audioBase64)) {
    return { ok: false, error: 'cloudflare.badAudio' }
  }
  var sourceLang = trimStr(body.sourceLang, 16) || 'fr'
  var targetLang = trimStr(body.targetLang, 16) || 'pl'
  return {
    ok: true,
    value: {
      audioBase64: audioBase64.replace(/\s+/g, ''),
      sourceLang: sourceLang,
      targetLang: targetLang,
    },
  }
}

function validateOcrInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'cloudflare.badPayload' }
  }
  var sourceLang = trimStr(body.sourceLang, 16) || 'fr'
  var targetLang = trimStr(body.targetLang, 16) || 'pl'
  var text = trimStr(body.text, 12000)
  var imageBase64 = trimStr(body.imageBase64, 10 * 1024 * 1024)
  var mimeType = trimStr(body.mimeType, 64) || 'image/jpeg'
  if (imageBase64) {
    if (!/^[A-Za-z0-9+/=\r\n]+$/.test(imageBase64)) {
      return { ok: false, error: 'cloudflare.badImage' }
    }
    if (!/^image\/(png|jpeg|jpg|webp|bmp|gif)$/i.test(mimeType)) {
      return { ok: false, error: 'cloudflare.badMime' }
    }
    return {
      ok: true,
      value: {
        kind: 'image',
        imageBase64: imageBase64.replace(/\s+/g, ''),
        mimeType: mimeType,
        text: '',
        sourceLang: sourceLang,
        targetLang: targetLang,
      },
    }
  }
  if (!text) return { ok: false, error: 'cloudflare.emptyInput' }
  return {
    ok: true,
    value: {
      kind: 'text',
      imageBase64: '',
      mimeType: '',
      text: text,
      sourceLang: sourceLang,
      targetLang: targetLang,
    },
  }
}

function resetRateLimits() {
  rateBuckets = {}
}

function takeRateLimit(userId, nowMs) {
  var key = trimStr(userId, 64)
  if (!key) return false
  var now = typeof nowMs === 'number' ? nowMs : Date.now()
  var keys = Object.keys(rateBuckets)
  if (keys.length > MAX_RATE_USERS) {
    for (var i = 0; i < keys.length; i++) {
      if (now - rateBuckets[keys[i]].start > RATE_WINDOW_MS) {
        delete rateBuckets[keys[i]]
      }
    }
  }
  var bucket = rateBuckets[key]
  if (!bucket || now - bucket.start >= RATE_WINDOW_MS) {
    rateBuckets[key] = { start: now, count: 1 }
    return true
  }
  if (bucket.count >= RATE_LIMIT) return false
  bucket.count += 1
  return true
}

function resolveApiBase(rawBase, appEnv) {
  var candidate = trimStr(rawBase, 300).replace(/\/+$/, '')
  var env = trimStr(appEnv, 32).toLowerCase()
  var testAllowed = env === 'test' || env === 'local' || env === 'development'
  if (testAllowed && /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/i.test(candidate)) {
    return candidate
  }
  return DEFAULT_API_BASE
}

function mapCloudflareError(statusCode, payload) {
  var msg = ''
  try {
    if (payload && Array.isArray(payload.errors) && payload.errors[0] && payload.errors[0].message) {
      msg = String(payload.errors[0].message).toLowerCase()
    }
  } catch (_e) {
    msg = ''
  }
  if (
    statusCode === 429 ||
    msg.indexOf('limit') >= 0 ||
    msg.indexOf('neuron') >= 0 ||
    msg.indexOf('quota') >= 0
  ) {
    return { status: 429, code: 'cloudflare.rateLimited' }
  }
  if (statusCode === 401 || statusCode === 403) {
    return { status: 502, code: 'cloudflare.authFailed' }
  }
  return { status: 502, code: 'cloudflare.upstreamError' }
}

function extractChatText(payload) {
  if (!payload || typeof payload !== 'object') return ''
  var res = payload.result !== undefined ? payload.result : payload
  if (!res || typeof res !== 'object') return ''
  if (typeof res.response === 'string') return res.response.trim()
  if (Array.isArray(res.choices) && res.choices[0] && res.choices[0].message) {
    var content = res.choices[0].message.content
    if (typeof content === 'string') return content.trim()
  }
  if (typeof res.text === 'string') return res.text.trim()
  return ''
}

function extractTranscriptText(payload) {
  if (!payload || typeof payload !== 'object') return ''
  var res = payload.result !== undefined ? payload.result : payload
  if (!res || typeof res !== 'object') return ''
  if (typeof res.text === 'string') return res.text.trim()
  return ''
}

function extractTranslatedText(payload) {
  if (!payload || typeof payload !== 'object') return ''
  var res = payload.result !== undefined ? payload.result : payload
  if (!res || typeof res !== 'object') return ''
  if (typeof res.translated_text === 'string') return res.translated_text.trim()
  return extractChatText(payload)
}

/**
 * Buduje payload żądania czatu/OCR z wyłączeniem ukrytych tokenów rozumowania dla Gemma 4.
 * Bez `enable_thinking: false` Gemma 4 zużywa do 100% limitu `max_tokens` na `reasoning_content`
 * (~2x koszt Neuronów i wolniejsza odpowiedź), zwracając pusty `content`.
 */
function buildChatPayload(messages, model, maxTokens) {
  var body = {
    messages: messages,
    max_tokens: maxTokens,
  }
  if (String(model || '').indexOf('gemma-4') >= 0) {
    body.chat_template_kwargs = { enable_thinking: false }
  }
  return body
}

var B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function base64ToBytes(b64) {
  var clean = trimStr(b64).replace(/[^A-Za-z0-9+/=]/g, '')
  if (!clean) return []
  var out = []
  for (var i = 0; i < clean.length; i += 4) {
    var e1 = B64_CHARS.indexOf(clean.charAt(i))
    var e2 = B64_CHARS.indexOf(clean.charAt(i + 1))
    var c3 = clean.charAt(i + 2)
    var c4 = clean.charAt(i + 3)
    var e3 = c3 === '=' || !c3 ? -1 : B64_CHARS.indexOf(c3)
    var e4 = c4 === '=' || !c4 ? -1 : B64_CHARS.indexOf(c4)
    if (e1 < 0 || e2 < 0) break
    out.push((e1 << 2) | (e2 >> 4))
    if (e3 >= 0) {
      out.push(((e2 & 15) << 4) | (e3 >> 2))
      if (e4 >= 0) {
        out.push(((e3 & 3) << 6) | e4)
      }
    }
  }
  return out
}

function parseOcrResponse(rawText) {
  var text = trimStr(rawText)
  if (!text) return { extractedText: '', translatedText: '' }
  var cleaned = text
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  if (cleaned.charAt(0) === '{') {
    try {
      var parsed = JSON.parse(cleaned)
      if (parsed && typeof parsed === 'object') {
        var ext = trimStr(parsed.extractedText || parsed.sourceText || parsed.original || '')
        var tr = trimStr(parsed.translatedText || parsed.translation || '')
        if (ext || tr) return { extractedText: ext || tr, translatedText: tr || ext }
      }
    } catch (_e) {
      /* fallback poniżej */
    }
  }
  return { extractedText: text, translatedText: text }
}

module.exports = {
  DEFAULT_API_BASE: DEFAULT_API_BASE,
  DEFAULT_MODELS: DEFAULT_MODELS,
  RATE_LIMIT: RATE_LIMIT,
  RATE_WINDOW_MS: RATE_WINDOW_MS,
  maskToken: maskToken,
  isAdminUser: isAdminUser,
  validateAdminConfigInput: validateAdminConfigInput,
  sanitizeChatMessages: sanitizeChatMessages,
  clampMaxTokens: clampMaxTokens,
  validateTranscribeInput: validateTranscribeInput,
  validateOcrInput: validateOcrInput,
  resetRateLimits: resetRateLimits,
  takeRateLimit: takeRateLimit,
  resolveApiBase: resolveApiBase,
  mapCloudflareError: mapCloudflareError,
  extractChatText: extractChatText,
  extractTranscriptText: extractTranscriptText,
  extractTranslatedText: extractTranslatedText,
  buildChatPayload: buildChatPayload,
  base64ToBytes: base64ToBytes,
  parseOcrResponse: parseOcrResponse,
}
