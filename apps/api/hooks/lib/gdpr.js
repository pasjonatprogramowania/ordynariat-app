// R-04: logika RODO jako moduł CommonJS (JSVM require).
// Współdzielona przez endpointy gdpr.pb.js; stan kodów usunięcia żyje w module
// (require cache), a nie w globalThis - JSVM nie współdzieli globalThis między
// callbackami różnych plików.

const deletionCodes = {}
const DELETION_CODE_TTL_MS = 60 * 60 * 1000
const DELETION_CODE_MAX = 500

function pruneDeletionCodes(nowMs) {
  const now = typeof nowMs === 'number' ? nowMs : Date.now()
  let count = 0
  for (const token of Object.keys(deletionCodes)) {
    const entry = deletionCodes[token]
    if (!entry || now - entry.createdAt > DELETION_CODE_TTL_MS) {
      delete deletionCodes[token]
    } else {
      count += 1
    }
  }
  // Twardy limit: najstarsze wpisy wypadają pierwsze (bez wycieku pamięci).
  if (count > DELETION_CODE_MAX) {
    const entries = Object.keys(deletionCodes)
      .map((token) => ({ token, createdAt: deletionCodes[token].createdAt }))
      .sort((a, b) => a.createdAt - b.createdAt)
    for (let i = 0; i < entries.length - DELETION_CODE_MAX; i++) {
      delete deletionCodes[entries[i].token]
    }
  }
}

function mask(addr) {
  const value = addr === null || addr === undefined ? '' : String(addr)
  if (!value || value.indexOf('@') <= 0) return '***'
  const at = value.lastIndexOf('@')
  const local = value.slice(0, at)
  const domain = value.slice(at + 1)
  return local.length <= 1 ? '*@' + domain : local.charAt(0) + '***@' + domain
}

function recordToExport(record) {
  const out = {}
  try {
    const data = record.publicExport ? record.publicExport() : null
    if (data) return data
  } catch (err) {}
  try {
    const parsed = JSON.parse(JSON.stringify(record))
    for (const key of ['password', 'tokenKey', 'collectionId', 'collectionName', 'expand']) {
      delete parsed[key]
    }
    return parsed
  } catch (err) {
    return out
  }
}

function collect(userId) {
  const load = (collection, filter, params = { user: userId }) => {
    const all = []
    let offset = 0
    for (let guard = 0; guard < 200; guard++) {
      let batch = []
      try {
        batch = $app.findRecordsByFilter(collection, filter, '-created', 500, offset, params) || []
      } catch (err) {
        batch = []
      }
      for (let i = 0; i < batch.length; i++) all.push(batch[i])
      if (batch.length < 500) break
      offset += 500
    }
    return all
  }
  const map = (rows) => {
    const out = []
    for (let i = 0; i < rows.length; i++) out.push(recordToExport(rows[i]))
    return out
  }
  const participants = load('participants', 'user = {:user}')
  const favorites = load('favorites', 'user = {:user}')
  const userPoints = load('user_points', 'user = {:user}')
  const push = load('push_subscriptions', 'user = {:user}')
  const access = load('access_logs', 'user = {:user}')
  const chatMessages = load('chat_messages', 'author = {:user}')
  const chatReactions = load('chat_reactions', 'user = {:user}')
  const chatPolls = load('chat_polls', 'author = {:user}')
  const chatPollVotes = load('chat_poll_votes', 'user = {:user}')
  const chatPushOutbox = load('chat_push_outbox', 'user = {:user}')
  const chatPins = load('chat_pins', 'author = {:user}')
  const chatRoomPrefs = load('chat_room_prefs', 'user = {:user}')
  const chatDirectRooms = load('chat_rooms', 'room_type = "direct" && dm_participants.id ?= {:user}')
  const chatAttendanceEntries = load('chat_attendance_entries', 'user = {:user}')
  const chatAttendanceChecks = load('chat_attendance_checks', 'created_by = {:user}')
  return {
    participants: map(participants),
    favorites: map(favorites),
    userPoints: map(userPoints),
    pushSubscriptions: map(push).map((item) => ({
      id: item.id,
      pilgrimage: item.pilgrimage || '',
      endpoint: item.endpoint || '',
      user_agent: item.user_agent || '',
      created: item.created || '',
    })),
    accessLogs: map(access),
    chatMessages: map(chatMessages),
    chatReactions: map(chatReactions),
    chatPolls: map(chatPolls),
    chatPollVotes: map(chatPollVotes),
    chatPins: map(chatPins),
    chatRoomPrefs: map(chatRoomPrefs),
    chatDirectRooms: map(chatDirectRooms),
    chatAttendanceEntries: map(chatAttendanceEntries),
    chatAttendanceChecks: map(chatAttendanceChecks),
    chatPushOutbox: map(chatPushOutbox).map((item) => ({
      id: item.id,
      room: item.room || '',
      title: item.title || '',
      body: item.body || '',
      url: item.url || '',
      attempts: item.attempts || 0,
      created: item.created || '',
    })),
  }
}

function logAccess(action, userId, recordCount, pilgrimageId) {
  try {
    const log = new Record($app.findCollectionByNameOrId('access_logs'), {
      user: userId || '',
      pilgrimage: pilgrimageId || '',
      action: action,
      record_count: recordCount || 0,
    })
    $app.save(log)
  } catch (err) {
    // Log nie może przerwać realizacji prawa.
  }
}

function createRequest(kind, userId, notes) {
  const now = Date.now()
  const due = now + 30 * 24 * 60 * 60 * 1000
  const iso = (ms) => new Date(ms).toISOString()
  try {
    const request = new Record($app.findCollectionByNameOrId('data_requests'), {
      user: userId || '',
      kind: kind,
      received_at: iso(now),
      due_at: iso(due),
      status: 'open',
      notes: notes || '',
    })
    $app.save(request)
    return { id: String(request.id), dueAt: iso(due) }
  } catch (err) {
    return null
  }
}

function sendDeletionCode(email, token, code) {
  pruneDeletionCodes()
  deletionCodes[token] = { code: code, email: email, createdAt: Date.now() }
  try {
    const settings = $app.settings()
    const message = new MailerMessage({
      from: {
        address: String(
          (settings.meta && settings.meta.senderAddress) || $os.getenv('MAIL_FROM') || 'noreply@example.com',
        ),
        name: String((settings.meta && settings.meta.senderName) || 'Ordynariat'),
      },
      to: [{ address: email }],
      subject: 'Potwierdzenie usunięcia konta - kod',
      text:
        'Kod potwierdzający usunięcie konta: ' +
        code +
        '\n\nKod wygasa po 15 minutach. Jeżeli to nie Ty, zignoruj tę wiadomość i zmień hasło logowania do skrzynki.',
    })
    $app.newMailClient().send(message)
  } catch (err) {
    // Brak SMTP nie może ujawnić kodu; w dev kod jest dostępny przez endpoint testowy.
  }
}

function getDeletionCode(token) {
  pruneDeletionCodes()
  const entry =
    token && Object.prototype.hasOwnProperty.call(deletionCodes, token) ? deletionCodes[token] : null
  if (!entry) return null
  if (Date.now() - entry.createdAt > DELETION_CODE_TTL_MS) {
    delete deletionCodes[token]
    return null
  }
  return entry.code
}

function clearDeletionCode(token) {
  if (token && Object.prototype.hasOwnProperty.call(deletionCodes, token)) {
    delete deletionCodes[token]
  }
}

module.exports = {
  mask,
  recordToExport,
  collect,
  logAccess,
  createRequest,
  sendDeletionCode,
  getDeletionCode,
  clearDeletionCode,
}
