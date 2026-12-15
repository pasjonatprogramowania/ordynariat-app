// ADR-0080 (#481, #482): serwerowe proxy Cloudflare Workers AI + konfiguracja tylko dla admina.
// Klucz API i Account ID nigdy nie trafiają do klienta, bundla ani logów.
// UWAGA JSVM: wszystko (łącznie z require) definiujemy wewnątrz każdego handlera.
console.log('HOOKLOAD cloudflareAi.pb.js')

routerAdd('GET', '/api/ordynariat/ai/cloudflare/status', (e) => {
  const groupFeatures = require(`${__hooks}/lib/groupFeatures.js`)
  if (groupFeatures.isPathBlocked($app, e.auth, '/api/ordynariat/ai/cloudflare/status'))
    throw new ForbiddenError(groupFeatures.DENIED_MESSAGE)
  const lib = require(__hooks + '/lib/cloudflareAi.js')
  const noStore = () => {
    try {
      e.response.header().set('Cache-Control', 'no-store')
    } catch (_err) {}
  }
  noStore()
  let info = {}
  let auth = null
  try {
    info = e.requestInfo() || {}
    auth = e.auth || info.auth || null
  } catch (_err) {
    auth = null
  }
  if (!auth || !auth.id) return e.json(401, { error: 'cloudflare.authRequired' })

  let rec = null
  try {
    const rows = $app.findRecordsByFilter('ai_provider_settings', 'provider = "cloudflare"', '', 1, 0)
    if (rows && rows.length > 0) rec = rows[0]
  } catch (_err) {
    rec = null
  }
  const envAccountId = String($os.getenv('CLOUDFLARE_ACCOUNT_ID') || '').trim()
  const envToken = String($os.getenv('CLOUDFLARE_API_TOKEN') || '').trim()
  const dbAccountId = rec ? String(rec.getString('account_id') || '').trim() : ''
  const dbTokenEnc = rec ? String(rec.getString('api_token_enc') || '').trim() : ''
  const accountId = dbAccountId || envAccountId
  const hasToken = Boolean(dbTokenEnc || envToken)
  const configured = Boolean(accountId && hasToken)
  const enabled = rec ? rec.getBool('enabled') : configured

  return e.json(200, {
    configured: configured,
    enabled: configured && enabled,
    chatModel:
      (rec && String(rec.getString('chat_model') || '').trim()) ||
      String($os.getenv('CLOUDFLARE_CHAT_MODEL') || '').trim() ||
      lib.DEFAULT_MODELS.chat,
    sttModel: (rec && String(rec.getString('stt_model') || '').trim()) || lib.DEFAULT_MODELS.stt,
    ocrModel: (rec && String(rec.getString('ocr_model') || '').trim()) || lib.DEFAULT_MODELS.ocr,
  })
})

routerAdd('GET', '/api/ordynariat/admin/cloudflare-ai', (e) => {
  const lib = require(__hooks + '/lib/cloudflareAi.js')
  try {
    e.response.header().set('Cache-Control', 'no-store')
  } catch (_err) {}
  let info = {}
  let auth = null
  try {
    info = e.requestInfo() || {}
    auth = e.auth || info.auth || null
  } catch (_err) {
    auth = null
  }
  if (!auth || !auth.id) return e.json(401, { error: 'cloudflare.authRequired' })
  if (!lib.isAdminUser(auth)) return e.json(403, { error: 'cloudflare.adminRequired' })

  let rec = null
  try {
    const rows = $app.findRecordsByFilter('ai_provider_settings', 'provider = "cloudflare"', '', 1, 0)
    if (rows && rows.length > 0) rec = rows[0]
  } catch (_err) {
    rec = null
  }
  const envAccountId = String($os.getenv('CLOUDFLARE_ACCOUNT_ID') || '').trim()
  const envToken = String($os.getenv('CLOUDFLARE_API_TOKEN') || '').trim()
  const dbAccountId = rec ? String(rec.getString('account_id') || '').trim() : ''
  const dbMask = rec ? String(rec.getString('api_token_mask') || '').trim() : ''
  const dbTokenEnc = rec ? String(rec.getString('api_token_enc') || '').trim() : ''
  const accountId = dbAccountId || envAccountId
  const apiTokenSource = dbTokenEnc ? 'db' : envToken ? 'env' : 'none'
  const apiTokenMasked = dbTokenEnc ? dbMask || '****' : envToken ? lib.maskToken(envToken) : ''
  const configured = Boolean(accountId && (dbTokenEnc || envToken))
  const enabled = rec ? rec.getBool('enabled') : configured

  return e.json(200, {
    configured: configured,
    enabled: enabled,
    accountId: accountId,
    apiTokenMasked: apiTokenMasked,
    apiTokenSource: apiTokenSource,
    chatModel:
      (rec && String(rec.getString('chat_model') || '').trim()) ||
      String($os.getenv('CLOUDFLARE_CHAT_MODEL') || '').trim() ||
      lib.DEFAULT_MODELS.chat,
    chatFallbackModel:
      (rec && String(rec.getString('chat_fallback_model') || '').trim()) ||
      String($os.getenv('CLOUDFLARE_CHAT_FALLBACK_MODEL') || '').trim() ||
      lib.DEFAULT_MODELS.chatFallback,
    sttModel: (rec && String(rec.getString('stt_model') || '').trim()) || lib.DEFAULT_MODELS.stt,
    ocrModel: (rec && String(rec.getString('ocr_model') || '').trim()) || lib.DEFAULT_MODELS.ocr,
    updatedAt: rec ? String(rec.getString('updated') || '') : '',
  })
})

routerAdd('PUT', '/api/ordynariat/admin/cloudflare-ai', (e) => {
  const lib = require(__hooks + '/lib/cloudflareAi.js')
  try {
    e.response.header().set('Cache-Control', 'no-store')
  } catch (_err) {}
  let info = {}
  let auth = null
  let body = {}
  try {
    info = e.requestInfo() || {}
    auth = e.auth || info.auth || null
    body = (info && info.body) || {}
  } catch (_err) {
    auth = null
  }
  if (!auth || !auth.id) return e.json(401, { error: 'cloudflare.authRequired' })
  if (!lib.isAdminUser(auth)) return e.json(403, { error: 'cloudflare.adminRequired' })

  const validated = lib.validateAdminConfigInput(body)
  if (!validated.ok) return e.json(400, { error: validated.error })
  const input = validated.value

  const resolveKey32 = () => {
    const raw = String($os.getenv('AI_SETTINGS_ENCRYPTION_KEY') || '').trim()
    const appEnv = String($os.getenv('APP_ENV') || '')
      .trim()
      .toLowerCase()
    const devMode = appEnv === 'development' || appEnv === 'local' || appEnv === 'test'
    if (!raw && !devMode) return ''
    const seed = raw || 'dev-only-ai-key-' + String($os.getenv('PB_ADMIN_PASSWORD') || 'local')
    return String($security.sha256(seed)).slice(0, 32)
  }

  let rec = null
  try {
    const rows = $app.findRecordsByFilter('ai_provider_settings', 'provider = "cloudflare"', '', 1, 0)
    if (rows && rows.length > 0) rec = rows[0]
  } catch (_err) {
    rec = null
  }
  if (!rec) {
    rec = new Record($app.findCollectionByNameOrId('ai_provider_settings'), { provider: 'cloudflare' })
  }

  rec.set('enabled', input.enabled)
  rec.set('account_id', input.accountId)
  rec.set('chat_model', input.chatModel)
  rec.set('chat_fallback_model', input.chatFallbackModel)
  rec.set('stt_model', input.sttModel)
  rec.set('ocr_model', input.ocrModel)
  rec.set('updated_by', String(auth.id))

  if (input.clearToken) {
    rec.set('api_token_enc', '')
    rec.set('api_token_mask', '')
  } else if (input.apiToken) {
    const key32 = resolveKey32()
    if (!key32) return e.json(500, { error: 'cloudflare.missingEncryptionKey' })
    rec.set('api_token_enc', $security.encrypt(input.apiToken, key32))
    rec.set('api_token_mask', lib.maskToken(input.apiToken))
  }

  $app.save(rec)

  // Audyt zmiany konfiguracji bez wartości tokenu (RODO art. 30 / #482).
  try {
    const pg = String(auth.get('assigned_pilgrimage') || '')
    const log = new Record($app.findCollectionByNameOrId('access_logs'), {
      user: String(auth.id),
      pilgrimage: pg,
      action: 'update_cloudflare_ai_config',
      record_count: 1,
    })
    $app.save(log)
  } catch (_err) {
    console.log('cloudflare_ai_audit_log_failed')
  }

  const envAccountId = String($os.getenv('CLOUDFLARE_ACCOUNT_ID') || '').trim()
  const envToken = String($os.getenv('CLOUDFLARE_API_TOKEN') || '').trim()
  const dbAccountId = String(rec.getString('account_id') || '').trim()
  const dbTokenEnc = String(rec.getString('api_token_enc') || '').trim()
  const dbMask = String(rec.getString('api_token_mask') || '').trim()
  const accountId = dbAccountId || envAccountId
  const apiTokenSource = dbTokenEnc ? 'db' : envToken ? 'env' : 'none'
  const apiTokenMasked = dbTokenEnc ? dbMask || '****' : envToken ? lib.maskToken(envToken) : ''
  const configured = Boolean(accountId && (dbTokenEnc || envToken))

  return e.json(200, {
    configured: configured,
    enabled: rec.getBool('enabled'),
    accountId: accountId,
    apiTokenMasked: apiTokenMasked,
    apiTokenSource: apiTokenSource,
    chatModel: String(rec.getString('chat_model') || ''),
    chatFallbackModel: String(rec.getString('chat_fallback_model') || ''),
    sttModel: String(rec.getString('stt_model') || ''),
    ocrModel: String(rec.getString('ocr_model') || ''),
    updatedAt: String(rec.getString('updated') || ''),
  })
})

routerAdd('POST', '/api/ordynariat/ai/cloudflare/chat', (e) => {
  const groupFeatures = require(`${__hooks}/lib/groupFeatures.js`)
  if (groupFeatures.isFeatureBlocked($app, e.auth, 'asystent'))
    throw new ForbiddenError(groupFeatures.DENIED_MESSAGE)
  const lib = require(__hooks + '/lib/cloudflareAi.js')
  try {
    e.response.header().set('Cache-Control', 'no-store')
  } catch (_err) {}
  let info = {}
  let auth = null
  let body = {}
  try {
    info = e.requestInfo() || {}
    auth = e.auth || info.auth || null
    body = (info && info.body) || {}
  } catch (_err) {
    auth = null
  }
  if (!auth || !auth.id) return e.json(401, { error: 'cloudflare.authRequired' })
  if (!lib.takeRateLimit(String(auth.id))) return e.json(429, { error: 'cloudflare.rateLimited' })

  const appEnv = String($os.getenv('APP_ENV') || '')
    .trim()
    .toLowerCase()
  const resolveCreds = () => {
    let rec = null
    try {
      const rows = $app.findRecordsByFilter('ai_provider_settings', 'provider = "cloudflare"', '', 1, 0)
      if (rows && rows.length > 0) rec = rows[0]
    } catch (_err) {
      rec = null
    }
    const envAccountId = String($os.getenv('CLOUDFLARE_ACCOUNT_ID') || '').trim()
    const envToken = String($os.getenv('CLOUDFLARE_API_TOKEN') || '').trim()
    const dbAccountId = rec ? String(rec.getString('account_id') || '').trim() : ''
    const dbTokenEnc = rec ? String(rec.getString('api_token_enc') || '').trim() : ''
    let dbToken = ''
    if (dbTokenEnc) {
      const rawKey = String($os.getenv('AI_SETTINGS_ENCRYPTION_KEY') || '').trim()
      const devMode = appEnv === 'development' || appEnv === 'local' || appEnv === 'test'
      const seed =
        rawKey || (devMode ? 'dev-only-ai-key-' + String($os.getenv('PB_ADMIN_PASSWORD') || 'local') : '')
      if (seed) {
        try {
          dbToken = String(
            $security.decrypt(dbTokenEnc, String($security.sha256(seed)).slice(0, 32)) || '',
          ).trim()
        } catch (_err) {
          dbToken = ''
        }
      }
    }
    const accountId = dbAccountId || envAccountId
    const token = dbToken || envToken
    const enabled = rec ? rec.getBool('enabled') : Boolean(accountId && token)
    return {
      configured: Boolean(accountId && token),
      enabled: Boolean(accountId && token && enabled),
      accountId: accountId,
      token: token,
      chatModel:
        (rec && String(rec.getString('chat_model') || '').trim()) ||
        String($os.getenv('CLOUDFLARE_CHAT_MODEL') || '').trim() ||
        lib.DEFAULT_MODELS.chat,
      chatFallbackModel:
        (rec && String(rec.getString('chat_fallback_model') || '').trim()) ||
        String($os.getenv('CLOUDFLARE_CHAT_FALLBACK_MODEL') || '').trim() ||
        lib.DEFAULT_MODELS.chatFallback,
    }
  }

  const creds = resolveCreds()
  if (!creds.configured || !creds.enabled) {
    return e.json(503, { error: 'cloudflare.notConfigured' })
  }
  const messages = lib.sanitizeChatMessages(body.messages, 6)
  if (!messages.length) return e.json(400, { error: 'cloudflare.emptyMessages' })
  const maxTokens = lib.clampMaxTokens(body.maxTokens)
  const apiBase = lib.resolveApiBase($os.getenv('CLOUDFLARE_AI_API_BASE'), appEnv)

  const callModel = (model) => {
    const res = $http.send({
      url: apiBase + '/accounts/' + encodeURIComponent(creds.accountId) + '/ai/run/' + model,
      method: 'POST',
      timeout: 25,
      headers: {
        Authorization: 'Bearer ' + creds.token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(lib.buildChatPayload(messages, model, maxTokens)),
    })
    return res
  }

  let usedModel = creds.chatModel
  let res = callModel(usedModel)
  if (
    res &&
    (res.statusCode === 400 || res.statusCode === 403 || res.statusCode === 404) &&
    creds.chatFallbackModel &&
    creds.chatFallbackModel !== usedModel
  ) {
    usedModel = creds.chatFallbackModel
    res = callModel(usedModel)
  }
  let payload = null
  try {
    payload = res && res.json ? res.json : JSON.parse(String((res && res.raw) || '{}'))
  } catch (_err) {
    payload = null
  }
  if (!res || res.statusCode < 200 || res.statusCode >= 300 || (payload && payload.success === false)) {
    const mapped = lib.mapCloudflareError(res ? res.statusCode : 502, payload)
    return e.json(mapped.status, { error: mapped.code })
  }
  const text = lib.extractChatText(payload)
  if (!text) return e.json(502, { error: 'cloudflare.emptyResponse' })
  return e.json(200, { text: text, model: usedModel })
})

routerAdd('POST', '/api/ordynariat/ai/cloudflare/transcribe', (e) => {
  const groupFeatures = require(`${__hooks}/lib/groupFeatures.js`)
  if (groupFeatures.isPathBlocked($app, e.auth, '/api/ordynariat/ai/cloudflare/transcribe'))
    throw new ForbiddenError(groupFeatures.DENIED_MESSAGE)
  const lib = require(__hooks + '/lib/cloudflareAi.js')
  try {
    e.response.header().set('Cache-Control', 'no-store')
  } catch (_err) {}
  let info = {}
  let auth = null
  let body = {}
  try {
    info = e.requestInfo() || {}
    auth = e.auth || info.auth || null
    body = (info && info.body) || {}
  } catch (_err) {
    auth = null
  }
  if (!auth || !auth.id) return e.json(401, { error: 'cloudflare.authRequired' })
  if (!lib.takeRateLimit(String(auth.id))) return e.json(429, { error: 'cloudflare.rateLimited' })

  const validated = lib.validateTranscribeInput(body)
  if (!validated.ok) return e.json(400, { error: validated.error })

  const appEnv = String($os.getenv('APP_ENV') || '')
    .trim()
    .toLowerCase()
  let rec = null
  try {
    const rows = $app.findRecordsByFilter('ai_provider_settings', 'provider = "cloudflare"', '', 1, 0)
    if (rows && rows.length > 0) rec = rows[0]
  } catch (_err) {
    rec = null
  }
  const envAccountId = String($os.getenv('CLOUDFLARE_ACCOUNT_ID') || '').trim()
  const envToken = String($os.getenv('CLOUDFLARE_API_TOKEN') || '').trim()
  const dbAccountId = rec ? String(rec.getString('account_id') || '').trim() : ''
  const dbTokenEnc = rec ? String(rec.getString('api_token_enc') || '').trim() : ''
  let dbToken = ''
  if (dbTokenEnc) {
    const rawKey = String($os.getenv('AI_SETTINGS_ENCRYPTION_KEY') || '').trim()
    const devMode = appEnv === 'development' || appEnv === 'local' || appEnv === 'test'
    const seed =
      rawKey || (devMode ? 'dev-only-ai-key-' + String($os.getenv('PB_ADMIN_PASSWORD') || 'local') : '')
    if (seed) {
      try {
        dbToken = String(
          $security.decrypt(dbTokenEnc, String($security.sha256(seed)).slice(0, 32)) || '',
        ).trim()
      } catch (_err) {
        dbToken = ''
      }
    }
  }
  const accountId = dbAccountId || envAccountId
  const token = dbToken || envToken
  const enabled = rec ? rec.getBool('enabled') : Boolean(accountId && token)
  if (!accountId || !token || !enabled) return e.json(503, { error: 'cloudflare.notConfigured' })

  const sttModel = (rec && String(rec.getString('stt_model') || '').trim()) || lib.DEFAULT_MODELS.stt
  const chatModel =
    (rec && String(rec.getString('chat_model') || '').trim()) ||
    String($os.getenv('CLOUDFLARE_CHAT_MODEL') || '').trim() ||
    lib.DEFAULT_MODELS.chat
  const chatFallbackModel =
    (rec && String(rec.getString('chat_fallback_model') || '').trim()) ||
    String($os.getenv('CLOUDFLARE_CHAT_FALLBACK_MODEL') || '').trim() ||
    lib.DEFAULT_MODELS.chatFallback
  const apiBase = lib.resolveApiBase($os.getenv('CLOUDFLARE_AI_API_BASE'), appEnv)

  const sttRes = $http.send({
    url: apiBase + '/accounts/' + encodeURIComponent(accountId) + '/ai/run/' + sttModel,
    method: 'POST',
    timeout: 25,
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      audio: validated.value.audioBase64,
      language: validated.value.sourceLang,
    }),
  })
  let sttPayload = null
  try {
    sttPayload = sttRes && sttRes.json ? sttRes.json : JSON.parse(String((sttRes && sttRes.raw) || '{}'))
  } catch (_err) {
    sttPayload = null
  }
  if (
    !sttRes ||
    sttRes.statusCode < 200 ||
    sttRes.statusCode >= 300 ||
    (sttPayload && sttPayload.success === false)
  ) {
    const mapped = lib.mapCloudflareError(sttRes ? sttRes.statusCode : 502, sttPayload)
    return e.json(mapped.status, { error: mapped.code })
  }
  const sourceText = lib.extractTranscriptText(sttPayload)
  if (!sourceText) return e.json(200, { sourceText: '', translatedText: '', model: sttModel })

  if (validated.value.sourceLang === validated.value.targetLang) {
    return e.json(200, { sourceText: sourceText, translatedText: sourceText, model: sttModel })
  }

  // Optymalizacja Neuronów (#481/#486): dedykowany m2m100-1.2b kosztuje ~1.24 Neuronów vs ~4.5+ na LLM czatu.
  const translateM2m = () =>
    $http.send({
      url: apiBase + '/accounts/' + encodeURIComponent(accountId) + '/ai/run/' + lib.DEFAULT_MODELS.mt,
      method: 'POST',
      timeout: 20,
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text: sourceText,
        source_lang: validated.value.sourceLang,
        target_lang: validated.value.targetLang,
      }),
    })

  const translateWith = (model) =>
    $http.send({
      url: apiBase + '/accounts/' + encodeURIComponent(accountId) + '/ai/run/' + model,
      method: 'POST',
      timeout: 20,
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(
        lib.buildChatPayload(
          [
            {
              role: 'system',
              content:
                'Przetłumacz z ' +
                validated.value.sourceLang +
                ' na ' +
                validated.value.targetLang +
                '. Zwróć samo tłumaczenie.',
            },
            { role: 'user', content: sourceText },
          ],
          model,
          256,
        ),
      ),
    })

  let mtRes = translateM2m()
  if (!mtRes || mtRes.statusCode < 200 || mtRes.statusCode >= 300) {
    const firstCode = mtRes ? mtRes.statusCode : 0
    if (firstCode !== 429) {
      mtRes = translateWith(chatFallbackModel || chatModel)
    }
  }
  let mtPayload = null
  try {
    mtPayload = mtRes && mtRes.json ? mtRes.json : JSON.parse(String((mtRes && mtRes.raw) || '{}'))
  } catch (_err) {
    mtPayload = null
  }
  if (
    !mtRes ||
    mtRes.statusCode < 200 ||
    mtRes.statusCode >= 300 ||
    (mtPayload && mtPayload.success === false)
  ) {
    const mapped = lib.mapCloudflareError(mtRes ? mtRes.statusCode : 502, mtPayload)
    return e.json(mapped.status, { error: mapped.code })
  }
  const translatedText = lib.extractTranslatedText(mtPayload) || sourceText
  return e.json(200, { sourceText: sourceText, translatedText: translatedText, model: sttModel })
})

routerAdd('POST', '/api/ordynariat/ai/cloudflare/ocr', (e) => {
  const groupFeatures = require(`${__hooks}/lib/groupFeatures.js`)
  if (groupFeatures.isPathBlocked($app, e.auth, '/api/ordynariat/ai/cloudflare/ocr'))
    throw new ForbiddenError(groupFeatures.DENIED_MESSAGE)
  const lib = require(__hooks + '/lib/cloudflareAi.js')
  try {
    e.response.header().set('Cache-Control', 'no-store')
  } catch (_err) {}
  let info = {}
  let auth = null
  let body = {}
  try {
    info = e.requestInfo() || {}
    auth = e.auth || info.auth || null
    body = (info && info.body) || {}
  } catch (_err) {
    auth = null
  }
  if (!auth || !auth.id) return e.json(401, { error: 'cloudflare.authRequired' })
  if (!lib.takeRateLimit(String(auth.id))) return e.json(429, { error: 'cloudflare.rateLimited' })

  const validated = lib.validateOcrInput(body)
  if (!validated.ok) return e.json(400, { error: validated.error })

  const appEnv = String($os.getenv('APP_ENV') || '')
    .trim()
    .toLowerCase()
  let rec = null
  try {
    const rows = $app.findRecordsByFilter('ai_provider_settings', 'provider = "cloudflare"', '', 1, 0)
    if (rows && rows.length > 0) rec = rows[0]
  } catch (_err) {
    rec = null
  }
  const envAccountId = String($os.getenv('CLOUDFLARE_ACCOUNT_ID') || '').trim()
  const envToken = String($os.getenv('CLOUDFLARE_API_TOKEN') || '').trim()
  const dbAccountId = rec ? String(rec.getString('account_id') || '').trim() : ''
  const dbTokenEnc = rec ? String(rec.getString('api_token_enc') || '').trim() : ''
  let dbToken = ''
  if (dbTokenEnc) {
    const rawKey = String($os.getenv('AI_SETTINGS_ENCRYPTION_KEY') || '').trim()
    const devMode = appEnv === 'development' || appEnv === 'local' || appEnv === 'test'
    const seed =
      rawKey || (devMode ? 'dev-only-ai-key-' + String($os.getenv('PB_ADMIN_PASSWORD') || 'local') : '')
    if (seed) {
      try {
        dbToken = String(
          $security.decrypt(dbTokenEnc, String($security.sha256(seed)).slice(0, 32)) || '',
        ).trim()
      } catch (_err) {
        dbToken = ''
      }
    }
  }
  const accountId = dbAccountId || envAccountId
  const token = dbToken || envToken
  const enabled = rec ? rec.getBool('enabled') : Boolean(accountId && token)
  if (!accountId || !token || !enabled) return e.json(503, { error: 'cloudflare.notConfigured' })

  const ocrModel = (rec && String(rec.getString('ocr_model') || '').trim()) || lib.DEFAULT_MODELS.ocr
  const chatModel =
    (rec && String(rec.getString('chat_model') || '').trim()) ||
    String($os.getenv('CLOUDFLARE_CHAT_MODEL') || '').trim() ||
    lib.DEFAULT_MODELS.chat
  const chatFallbackModel =
    (rec && String(rec.getString('chat_fallback_model') || '').trim()) ||
    String($os.getenv('CLOUDFLARE_CHAT_FALLBACK_MODEL') || '').trim() ||
    lib.DEFAULT_MODELS.chatFallback
  const apiBase = lib.resolveApiBase($os.getenv('CLOUDFLARE_AI_API_BASE'), appEnv)
  const v = validated.value
  if (v.kind === 'text' && v.sourceLang === v.targetLang) {
    return e.json(200, { extractedText: v.text, translatedText: v.text, model: 'noop' })
  }

  let model = v.kind === 'image' ? ocrModel : lib.DEFAULT_MODELS.mt
  let messages
  if (v.kind === 'image') {
    messages = [
      {
        role: 'system',
        content:
          'Odczytaj tekst (' +
          v.sourceLang +
          ') i przetłumacz na ' +
          v.targetLang +
          '. Zwróć JSON: {"extractedText":"...","translatedText":"..."}.',
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Odczytaj tekst i przetłumacz.' },
          {
            type: 'image_url',
            image_url: { url: 'data:' + v.mimeType + ';base64,' + v.imageBase64 },
          },
        ],
      },
    ]
  } else {
    messages = [
      {
        role: 'system',
        content: 'Przetłumacz z ' + v.sourceLang + ' na ' + v.targetLang + '. Zwróć samo tłumaczenie.',
      },
      { role: 'user', content: v.text },
    ]
  }

  const run = (targetModel) =>
    $http.send({
      url: apiBase + '/accounts/' + encodeURIComponent(accountId) + '/ai/run/' + targetModel,
      method: 'POST',
      timeout: 25,
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(
        targetModel === lib.DEFAULT_MODELS.mt
          ? { text: v.text, source_lang: v.sourceLang, target_lang: v.targetLang }
          : lib.buildChatPayload(messages, targetModel, 512),
      ),
    })

  let res = run(model)
  const fallbackModel = v.kind === 'image' ? lib.DEFAULT_MODELS.ocrFallback : chatFallbackModel || chatModel
  if (
    res &&
    (res.statusCode === 400 || res.statusCode === 403 || res.statusCode === 404) &&
    fallbackModel &&
    fallbackModel !== model
  ) {
    model = fallbackModel
    res = run(model)
  }
  let payload = null
  try {
    payload = res && res.json ? res.json : JSON.parse(String((res && res.raw) || '{}'))
  } catch (_err) {
    payload = null
  }
  if (!res || res.statusCode < 200 || res.statusCode >= 300 || (payload && payload.success === false)) {
    const mapped = lib.mapCloudflareError(res ? res.statusCode : 502, payload)
    return e.json(mapped.status, { error: mapped.code })
  }
  const rawText = v.kind === 'image' ? lib.extractChatText(payload) : lib.extractTranslatedText(payload)
  if (!rawText) return e.json(502, { error: 'cloudflare.emptyResponse' })
  if (v.kind === 'image') {
    const parsed = lib.parseOcrResponse(rawText)
    return e.json(200, {
      extractedText: parsed.extractedText,
      translatedText: parsed.translatedText,
      model: model,
    })
  }
  return e.json(200, { extractedText: v.text, translatedText: rawText, model: model })
})
