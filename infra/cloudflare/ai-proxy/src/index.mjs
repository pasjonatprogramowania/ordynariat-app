// Opcjonalny Cloudflare Worker AI proxy (ADR-0080, #481).
// Weryfikuje token sesji PocketBase (brak anonimowych żądań), wymusza CORS
// z ALLOWED_ORIGIN, przycina historię czatu i nie loguje treści promptów/audio.

const DEFAULT_CHAT_MODEL = '@cf/google/gemma-4-26b-a4b-it'
const DEFAULT_CHAT_FALLBACK = '@cf/meta/llama-3.1-8b-instruct-fp8-fast'
const DEFAULT_STT_MODEL = '@cf/openai/whisper-large-v3-turbo'
const DEFAULT_MT_MODEL = '@cf/meta/m2m100-1.2b'
const DEFAULT_OCR_MODEL = '@cf/google/gemma-4-26b-a4b-it'
const DEFAULT_OCR_FALLBACK = '@cf/google/gemma-4-26b-a4b-it'
const RATE_LIMIT = 60
const RATE_WINDOW_MS = 60 * 60 * 1000

const rateMap = new Map()

function corsHeaders(origin, allowedOrigin) {
  const allowed = String(allowedOrigin || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const allow = origin && (allowed.includes('*') || allowed.includes(origin)) ? origin : allowed[0] || ''
  const headers = {
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  }
  if (allow) {
    headers['Access-Control-Allow-Origin'] = allow
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type'
    headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS'
  }
  return headers
}

function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

function takeLimit(userId, nowMs = Date.now()) {
  const entry = rateMap.get(userId)
  if (!entry || nowMs - entry.start >= RATE_WINDOW_MS) {
    rateMap.set(userId, { start: nowMs, count: 1 })
    return true
  }
  if (entry.count >= RATE_LIMIT) return false
  entry.count += 1
  return true
}

export function resetWorkerRateLimits() {
  rateMap.clear()
}

async function verifyPocketBaseUser(authHeader, pbUrl, fetchImpl) {
  const token = String(authHeader || '').trim()
  const base = String(pbUrl || '')
    .trim()
    .replace(/\/+$/, '')
  if (!token || !base) return null
  try {
    const res = await fetchImpl(`${base}/api/collections/users/auth-refresh`, {
      method: 'POST',
      headers: { Authorization: token },
    })
    if (!res.ok) return null
    const data = await res.json()
    return data?.record?.id ? String(data.record.id) : null
  } catch {
    return null
  }
}

function trimMessages(messages, limit = 6) {
  if (!Array.isArray(messages)) return []
  let system = null
  const rest = []
  for (const m of messages) {
    if (!m || typeof m !== 'object') continue
    const role = String(m.role || '').trim()
    const content = String(m.content || '')
      .trim()
      .slice(0, 8000)
    if (!content) continue
    if (role === 'system' && !system) system = { role: 'system', content }
    else if (role === 'user' || role === 'assistant') rest.push({ role, content })
  }
  const sliced = rest.length > limit ? rest.slice(-limit) : rest
  return system ? [system, ...sliced] : sliced
}

function extractText(res) {
  if (!res || typeof res !== 'object') return ''
  if (typeof res.translated_text === 'string') return res.translated_text.trim()
  if (typeof res.response === 'string') return res.response.trim()
  if (Array.isArray(res.choices) && res.choices[0]?.message?.content) {
    return String(res.choices[0].message.content).trim()
  }
  if (typeof res.text === 'string') return res.text.trim()
  return ''
}

function buildChatRunPayload(messages, model, maxTokens) {
  const body = { messages, max_tokens: maxTokens }
  if (String(model || '').includes('gemma-4')) {
    body.chat_template_kwargs = { enable_thinking: false }
  }
  return body
}

function isQuotaError(err) {
  const msg = String(err?.message || err || '').toLowerCase()
  return err?.status === 429 || msg.includes('limit') || msg.includes('quota') || msg.includes('neuron')
}

async function runWithFallback(ai, primary, fallback, payloadOrMessages, maxTokens) {
  const build = (m) =>
    Array.isArray(payloadOrMessages)
      ? buildChatRunPayload(payloadOrMessages, m, maxTokens)
      : payloadOrMessages
  try {
    return { model: primary, result: await ai.run(primary, build(primary)) }
  } catch (err) {
    if (isQuotaError(err) || !fallback || fallback === primary) throw err
    return { model: fallback, result: await ai.run(fallback, build(fallback)) }
  }
}

export function createWorkerHandler({ fetchImpl = fetch } = {}) {
  return {
    async fetch(request, env) {
      const origin = request.headers.get('Origin') || ''
      const headers = corsHeaders(origin, env?.ALLOWED_ORIGIN)

      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers })
      }
      if (request.method !== 'POST') {
        return json(405, { error: 'cloudflare.methodNotAllowed' }, headers)
      }
      if (!env?.AI || typeof env.AI.run !== 'function') {
        return json(503, { error: 'cloudflare.notConfigured' }, headers)
      }

      const userId = await verifyPocketBaseUser(request.headers.get('Authorization'), env.PB_URL, fetchImpl)
      if (!userId) return json(401, { error: 'cloudflare.authRequired' }, headers)
      if (!takeLimit(userId)) return json(429, { error: 'cloudflare.rateLimited' }, headers)

      let body
      try {
        body = await request.json()
      } catch {
        return json(400, { error: 'cloudflare.badPayload' }, headers)
      }

      const path = new URL(request.url).pathname
      const chatModel = String(env.CLOUDFLARE_CHAT_MODEL || '').trim() || DEFAULT_CHAT_MODEL
      const chatFallback = String(env.CLOUDFLARE_CHAT_FALLBACK_MODEL || '').trim() || DEFAULT_CHAT_FALLBACK
      const sttModel = String(env.CLOUDFLARE_STT_MODEL || '').trim() || DEFAULT_STT_MODEL
      const ocrModel = String(env.CLOUDFLARE_OCR_MODEL || '').trim() || DEFAULT_OCR_MODEL

      try {
        if (path === '/chat') {
          const messages = trimMessages(body?.messages)
          if (!messages.length) return json(400, { error: 'cloudflare.emptyMessages' }, headers)
          const rawMax = Number(body?.maxTokens)
          const maxTokens = Number.isFinite(rawMax) ? Math.min(1024, Math.max(16, Math.floor(rawMax))) : 384
          const { model, result } = await runWithFallback(
            env.AI,
            chatModel,
            chatFallback,
            messages,
            maxTokens,
          )
          const text = extractText(result)
          if (!text) return json(502, { error: 'cloudflare.emptyResponse' }, headers)
          return json(200, { text, model }, headers)
        }

        if (path === '/transcribe') {
          const audioBase64 = String(body?.audioBase64 || '').trim()
          if (!audioBase64) return json(400, { error: 'cloudflare.badAudio' }, headers)
          const sourceLang = String(body?.sourceLang || 'fr').trim()
          const targetLang = String(body?.targetLang || 'pl').trim()
          const sttResult = await env.AI.run(sttModel, { audio: audioBase64, language: sourceLang })
          const sourceText = extractText(sttResult)
          if (!sourceText || sourceLang === targetLang) {
            return json(200, { sourceText, translatedText: sourceText, model: sttModel }, headers)
          }
          let mtRes
          try {
            mtRes = await env.AI.run(DEFAULT_MT_MODEL, {
              text: sourceText,
              source_lang: sourceLang,
              target_lang: targetLang,
            })
          } catch (err) {
            if (isQuotaError(err)) throw err
            const fallback = await runWithFallback(
              env.AI,
              chatFallback || chatModel,
              chatModel,
              [
                {
                  role: 'system',
                  content: `Przetłumacz z ${sourceLang} na ${targetLang}. Zwróć samo tłumaczenie.`,
                },
                { role: 'user', content: sourceText },
              ],
              256,
            )
            mtRes = fallback.result
          }
          return json(
            200,
            { sourceText, translatedText: extractText(mtRes) || sourceText, model: sttModel },
            headers,
          )
        }

        if (path === '/ocr') {
          const sourceLang = String(body?.sourceLang || 'fr').trim()
          const targetLang = String(body?.targetLang || 'pl').trim()
          const imageBase64 = String(body?.imageBase64 || '').trim()
          const text = String(body?.text || '').trim()
          if (!imageBase64 && !text) return json(400, { error: 'cloudflare.emptyInput' }, headers)
          if (imageBase64) {
            const mimeType = String(body?.mimeType || 'image/jpeg').trim()
            const { model, result } = await runWithFallback(
              env.AI,
              ocrModel,
              DEFAULT_OCR_FALLBACK,
              [
                {
                  role: 'system',
                  content: `Odczytaj tekst (${sourceLang}) i przetłumacz na ${targetLang}. Zwróć JSON {"extractedText":"...","translatedText":"..."}.`,
                },
                {
                  role: 'user',
                  content: [
                    { type: 'text', text: 'Odczytaj i przetłumacz.' },
                    { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } },
                  ],
                },
              ],
              512,
            )
            const raw = extractText(result)
            let extractedText = raw
            let translatedText = raw
            try {
              const parsed = JSON.parse(raw.replace(/^```json\s*|\s*```$/g, '').trim())
              if (parsed?.extractedText || parsed?.translatedText) {
                extractedText = String(parsed.extractedText || parsed.translatedText)
                translatedText = String(parsed.translatedText || parsed.extractedText)
              }
            } catch {
              /* surowy tekst zamiast JSON */
            }
            return json(200, { extractedText, translatedText, model }, headers)
          }
          if (sourceLang === targetLang) {
            return json(200, { extractedText: text, translatedText: text, model: 'noop' }, headers)
          }
          let mtResult
          let mtModel = DEFAULT_MT_MODEL
          try {
            mtResult = await env.AI.run(DEFAULT_MT_MODEL, {
              text,
              source_lang: sourceLang,
              target_lang: targetLang,
            })
          } catch (err) {
            if (isQuotaError(err)) throw err
            const fallback = await runWithFallback(
              env.AI,
              chatFallback || chatModel,
              chatModel,
              [
                {
                  role: 'system',
                  content: `Przetłumacz z ${sourceLang} na ${targetLang}. Zwróć samo tłumaczenie.`,
                },
                { role: 'user', content: text },
              ],
              512,
            )
            mtModel = fallback.model
            mtResult = fallback.result
          }
          return json(
            200,
            { extractedText: text, translatedText: extractText(mtResult), model: mtModel },
            headers,
          )
        }

        return json(404, { error: 'cloudflare.notFound' }, headers)
      } catch (err) {
        if (isQuotaError(err)) return json(429, { error: 'cloudflare.rateLimited' }, headers)
        return json(502, { error: 'cloudflare.upstreamError' }, headers)
      }
    },
  }
}

export default createWorkerHandler()
