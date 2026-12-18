// ADR-0105 (#583, część D): transmisja tłumaczenia mszy (jeden nadawca → wielu słuchaczy).
//
// POST /api/ordynariat/live-mass/broadcaster-token  admin/superadmin → { token, expiresAt, mount }
// POST /api/ordynariat/live-mass/ticket             zalogowany, flaga `msza` → { ticket, streamUrl, expiresAt }
// GET  /api/ordynariat/live-mass/status             publiczny → { live, mode: voice | machine }
// POST /api/ordynariat/live-mass/icecast/source-auth    wywołuje Icecast (stream_auth)
// POST /api/ordynariat/live-mass/icecast/listener-auth  wywołuje Icecast (listener_add)
//
// Sekret HMAC tylko w `LIVE_MASS_SECRET` (env serwera). Tokeny i bilety nie trafiają do logów.

routerAdd('POST', '/api/ordynariat/live-mass/broadcaster-token', (e) => {
  const lib = require(`${__hooks}/lib/liveMass.js`)
  const auth = e.auth
  if (!auth) return e.json(401, { message: 'Wymagane zalogowanie.' })
  const actor = {
    role: String(auth.get('role') || ''),
    isSuperadmin:
      e.hasSuperuserAuth() ||
      auth.get('is_superadmin') === true ||
      String(auth.get('is_superadmin')) === 'true',
  }
  if (!lib.canBroadcast(actor)) return e.json(403, { message: 'Nadawać może tylko organizator.' })
  const secret = String($os.getenv('LIVE_MASS_SECRET') || '')
  const exp = Math.floor(Date.now() / 1000) + lib.SOURCE_TTL_SECONDS
  let token = ''
  try {
    token = lib.signToken((text, key) => $security.hs256(text, key), secret, 'source', auth.id, exp)
  } catch (err) {
    return e.json(503, { message: 'Transmisja nie jest skonfigurowana na serwerze.' })
  }
  e.response.header().set('Cache-Control', 'no-store')
  return e.json(200, { token: token, expiresAt: new Date(exp * 1000).toISOString(), mount: lib.LIVE_MOUNT })
})

routerAdd('POST', '/api/ordynariat/live-mass/ticket', (e) => {
  const groupFeatures = require(`${__hooks}/lib/groupFeatures.js`)
  if (groupFeatures.isFeatureBlocked($app, e.auth, 'msza'))
    throw new ForbiddenError(groupFeatures.DENIED_MESSAGE)
  const lib = require(`${__hooks}/lib/liveMass.js`)
  const auth = e.auth
  if (!auth) return e.json(401, { message: 'Zaloguj się, aby słuchać transmisji.' })
  const secret = String($os.getenv('LIVE_MASS_SECRET') || '')
  const exp = Math.floor(Date.now() / 1000) + lib.LISTENER_TTL_SECONDS
  let ticket = ''
  try {
    ticket = lib.signToken((text, key) => $security.hs256(text, key), secret, 'listener', auth.id, exp)
  } catch (err) {
    return e.json(503, { message: 'Transmisja nie jest skonfigurowana na serwerze.' })
  }
  e.response.header().set('Cache-Control', 'no-store')
  return e.json(200, {
    ticket: ticket,
    streamUrl: '/live' + lib.LIVE_MOUNT + '?ticket=' + encodeURIComponent(ticket),
    expiresAt: new Date(exp * 1000).toISOString(),
  })
})

routerAdd('GET', '/api/ordynariat/live-mass/status', (e) => {
  const lib = require(`${__hooks}/lib/liveMass.js`)
  const base = String($os.getenv('LIVE_MASS_ICECAST_URL') || 'http://icecast:8000')
  let status = { live: false, listeners: 0, mode: 'machine' }
  try {
    const res = $http.send({ url: base + '/status-json.xsl', method: 'GET', timeout: 3 })
    if (res.statusCode === 200) status = lib.statusFromIcecast(res.json)
  } catch (err) {
    // Icecast niedostępny = brak transmisji (odbiornik i tak odpyta ponownie).
  }
  e.response.header().set('Cache-Control', 'no-store')
  return e.json(200, { live: status.live, mode: status.mode })
})

routerAdd('POST', '/api/ordynariat/live-mass/icecast/source-auth', (e) => {
  const lib = require(`${__hooks}/lib/liveMass.js`)
  const body = (e.requestInfo() || {}).body || {}
  const secret = String($os.getenv('LIVE_MASS_SECRET') || '')
  const now = Math.floor(Date.now() / 1000)
  const hmac = (text, key) => $security.hs256(text, key)
  const ok =
    String(body.action || '') === 'stream_auth' &&
    lib.isLiveMount(body.mount) &&
    lib.verifyToken(hmac, secret, String(body.pass || ''), 'source', now) !== null
  if (ok) e.response.header().set('icecast-auth-user', '1')
  else e.response.header().set('icecast-auth-message', 'forbidden')
  return e.json(ok ? 200 : 403, { ok: ok })
})

routerAdd('POST', '/api/ordynariat/live-mass/icecast/listener-auth', (e) => {
  const lib = require(`${__hooks}/lib/liveMass.js`)
  const body = (e.requestInfo() || {}).body || {}
  const secret = String($os.getenv('LIVE_MASS_SECRET') || '')
  const now = Math.floor(Date.now() / 1000)
  const hmac = (text, key) => $security.hs256(text, key)
  const ok =
    String(body.action || '') === 'listener_add' &&
    lib.isLiveMount(body.mount) &&
    lib.verifyToken(hmac, secret, lib.ticketFromMount(body.mount), 'listener', now) !== null
  if (ok) e.response.header().set('icecast-auth-user', '1')
  else e.response.header().set('icecast-auth-message', 'forbidden')
  return e.json(ok ? 200 : 403, { ok: ok })
})
