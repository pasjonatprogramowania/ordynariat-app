// ADR-0048 / ADR-0049 / ADR-0060: walidacja wiadomości czatu, DM, cytowania, wzmianek, last_message_at, push (z wyciszeniem).
// ADR-0060: treść wiadomości jest szyfrogramem E2E — serwer jej nie parsuje, nie loguje i nie wysyła w push.
console.log('HOOKLOAD chatMessages.pb.js')

onRecordCreateRequest((e) => {
  // Pierwszy hook żądania rezerwuje klucz i opakowuje resztę łańcucha (także e.next()).
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {
    /* ignore */
  }
  require(__hooks + '/lib/idempotency.js').guard(e, info, () => e.next())
}, 'chat_messages')

onRecordCreateRequest((e) => {
  var helpers = require(__hooks + '/lib/chatHelpers.js')
  var fail = function (msg) {
    throw new BadRequestError(msg)
  }
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {
    /* ignore */
  }
  var auth = e.auth || (info && info.auth) || null
  var isSU = (function () {
    try {
      if (typeof e.hasSuperuserAuth === 'function') return !!e.hasSuperuserAuth()
    } catch (_e) {
      /* ignore */
    }
    try {
      if (info && typeof info.hasSuperuserAuth === 'function') return !!info.hasSuperuserAuth()
    } catch (_e) {
      /* ignore */
    }
    return false
  })()
  if (isSU) {
    e.next()
    return
  }

  var authId = auth ? String(auth.id || '') : ''
  var role = (function () {
    try {
      return auth ? String(auth.get('role') || '') : ''
    } catch (_e) {
      return ''
    }
  })()
  if (!authId) fail('Wymagane logowanie.')

  var rec = e.record
  var roomId = String(rec.get('room') || '')
  if (!roomId) fail('Wybierz pokój.')
  var room = null
  try {
    room = $app.findRecordById('chat_rooms', roomId)
  } catch (_e) {
    /* ignore */
  }
  if (!room) fail('Pokój nie istnieje.')

  if (!helpers.isRoomMember($app, room, authId, role)) fail('Brak dostępu do tego pokoju.')

  var roomType = helpers.getRoomType(room)
  var dmMembers = helpers.readStringArrayField(room, 'dm_participants')

  rec.set('author', authId)
  rec.set('author_name', helpers.findAuthorName($app, room, authId))
  rec.set('pilgrimage', String(room.get('pilgrimage') || ''))
  rec.set('group', String(room.get('group') || ''))
  rec.set('room_type', roomType)
  rec.set('dm_participants', dmMembers)

  var body = helpers.sanitizeText(rec.get('body'))
  var type = String(rec.get('type') || 'text')
  var allowedTypes = ['text', 'image', 'video', 'audio', 'file', 'poll']
  if (type === 'system') fail('Wiadomość systemowa jest tworzona wyłącznie przez serwer.')
  if (allowedTypes.indexOf(type) === -1) fail('Nieprawidłowy typ wiadomości.')

  // ADR-0060: treść użytkownika wyłącznie jako szyfrogram. Ankieta zachowuje jawne pytanie
  // (jest też w chat_polls); wiadomości systemowe tworzy serwer poza tym hookiem.
  var cipher = String(rec.get('ciphertext') || '')
  var iv = String(rec.get('iv') || '')
  var keyVersion = Number(rec.get('key_version') || 0)
  var encrypted = cipher !== ''
  if (encrypted) {
    if (cipher.length < 40 || iv.length < 16) fail('Nieprawidłowy szyfrogram wiadomości.')
    if (!(keyVersion >= 1) || Math.floor(keyVersion) !== keyVersion) fail('Nieprawidłowa wersja klucza.')
    if (body) fail('Wiadomość zaszyfrowana nie może zawierać jawnego tekstu.')
    var keyRows = []
    try {
      keyRows = $app.findRecordsByFilter(
        'chat_room_keys',
        'room = {:r} && user = {:u} && key_version = {:v}',
        '',
        1,
        0,
        { r: roomId, u: authId, v: keyVersion },
      )
    } catch (_e) {
      keyRows = []
    }
    if (!keyRows || keyRows.length === 0)
      fail('Nie masz klucza tego pokoju. Odśwież czat i spróbuj ponownie.')
    // Po rotacji (odejście członka) nowe wiadomości muszą iść pod bieżącą wersją: stara wersja
    // jest znana byłemu członkowi, więc wiadomość pod nią byłaby dla niego czytelna z szyfrogramu.
    var e2eeLib = require(__hooks + '/lib/chatE2ee.js')
    if (keyVersion !== e2eeLib.currentVersion(e2eeLib.roomKeyRows($app, roomId)))
      fail('Klucz pokoju jest nieaktualny. Odśwież czat i spróbuj ponownie.')
  } else {
    rec.set('iv', '')
    rec.set('key_version', 0)
    if (type === 'text' || (body && type !== 'poll')) {
      fail('Wiadomość musi być zaszyfrowana. Zaktualizuj aplikację i spróbuj ponownie.')
    }
  }
  var cleanBody = body.length > helpers.MAX_BODY ? body.slice(0, helpers.MAX_BODY) : body
  rec.set('body', cleanBody)

  // Serwer nie widzi treści, więc linki wykrywa klient po odszyfrowaniu.
  var links = encrypted ? [] : helpers.extractLinks(cleanBody)
  rec.set('link_urls', links.length ? links : [])

  // Cytowanie / odpowiedź na wiadomość z tego samego pokoju
  var replyToId = String(rec.get('reply_to') || '').trim()
  if (replyToId) {
    var parentMsg = null
    try {
      parentMsg = $app.findRecordById('chat_messages', replyToId)
    } catch (_e) {
      parentMsg = null
    }
    if (!parentMsg || String(parentMsg.get('room') || '') !== roomId) {
      fail('Nie znaleziono wiadomości źródłowej w tym pokoju.')
    }
    var pBody = String(parentMsg.get('body') || '').trim()
    var pType = String(parentMsg.get('type') || 'text')
    var pFallback = pType === 'poll' ? 'Ankieta' : pType === 'system' ? 'Informacja systemowa' : 'Załącznik'
    rec.set('reply_author_name', String(parentMsg.get('author_name') || 'Uczestnik'))
    // Rodzic zaszyfrowany: podgląd uzupełnia klient lokalnie po odszyfrowaniu.
    var parentEncrypted = String(parentMsg.get('ciphertext') || '') !== ''
    rec.set('reply_preview', parentEncrypted ? '' : helpers.formatShortPreview(pBody || pFallback, 160))
  } else {
    rec.set('reply_author_name', '')
    rec.set('reply_preview', '')
  }

  // Wzmianki (@all / @Imię)
  var rawMentions = null
  try {
    rawMentions = rec.get('mentions')
    if (!rawMentions && typeof rec.getString === 'function') {
      rawMentions = rec.getString('mentions')
    }
  } catch (_e) {
    rawMentions = null
  }
  rec.set('mentions', helpers.filterMentions($app, room, helpers.normalizeMentions(rawMentions, cleanBody)))

  var files
  try {
    files = rec.get('attachments')
  } catch (_e) {
    files = null
  }
  if (Array.isArray(files) && files.length > helpers.MAX_ATTACHMENTS) {
    fail('Zbyt wiele załączników.')
  }
  // ADR-0062: plik szyfruje klient (klucz w kopercie szyfrogramu); w magazynie tylko `file<i>.bin` / `thumb<i>.bin`,
  // bez jawnej nazwy i typu. Jawny załącznik pochodzi ze starej wersji aplikacji.
  var uploads = []
  try {
    uploads = rec.getUnsavedFiles('attachments') || []
  } catch (_e) {
    uploads = []
  }
  if (uploads.length > 0) {
    if (!encrypted) fail('Załączniki muszą być zaszyfrowane. Zaktualizuj aplikację i spróbuj ponownie.')
    for (var fi = 0; fi < uploads.length; fi++) {
      var original = String(uploads[fi].originalName || uploads[fi].name || '')
      if (!/^(file|thumb)\d{1,2}\.bin$/.test(original)) fail('Nieprawidłowy zaszyfrowany załącznik.')
    }
  }

  e.next()
}, 'chat_messages')

onRecordAfterCreateSuccess((e) => {
  // Najpierw reszta łańcucha PocketBase (m.in. rozgłoszenie realtime) — bez tego SSE milczy (#364).
  e.next()
  // last_message_at + push outbox - best effort, nie blokuje
  try {
    var helpers = require(__hooks + '/lib/chatHelpers.js')
    var groupFeatures = require(__hooks + '/lib/groupFeatures.js')
    var rec = e.record
    var roomId = String(rec.get('room') || '')
    var authorId = String(rec.get('author') || '')
    if (!roomId) return
    var room = null
    try {
      room = $app.findRecordById('chat_rooms', roomId)
    } catch (_e) {
      return
    }
    if (!room) return

    try {
      room.set('last_message_at', new Date().toISOString())
      $app.save(room)
    } catch (_e) {
      /* ignore */
    }

    try {
      var pgId = String(room.get('pilgrimage') || '')
      if (groupFeatures.isPilgrimageChatDisabled($app, pgId)) return
      var roomGroupIds = helpers.roomGroupIds(room)
      var roomType = helpers.getRoomType(room)
      var roomName =
        roomType === 'direct'
          ? String(rec.get('author_name') || 'Wiadomość prywatna')
          : String(room.get('name') || 'Czat')
      var body = String(rec.get('body') || '')
      var authorName = String(rec.get('author_name') || '')
      // ADR-0060: push nie niesie treści (ani nazwiska autora) zaszyfrowanej wiadomości.
      var pushEncrypted = String(rec.get('ciphertext') || '') !== ''
      var preview = pushEncrypted
        ? 'Nowa wiadomość'
        : roomType === 'direct'
          ? body || 'Nowa wiadomość prywatna'
          : (authorName ? authorName + ': ' : '') + (body || 'Nowa wiadomość')
      var shortBody = preview.length > 120 ? preview.slice(0, 117) + '...' : preview
      // ADR-0063 pkt 4: wzmiankowani dostają szyfrogram podglądu (SW odszyfruje go kluczem pokoju).
      var mentionList = helpers.readStringArrayField(rec, 'mentions')
      var mentionAll = mentionList.indexOf('all') !== -1
      var cipherText = String(rec.get('ciphertext') || '')
      var cipherPreview =
        pushEncrypted && cipherText.length <= 2400
          ? {
              ciphertext: cipherText,
              iv: String(rec.get('iv') || ''),
              version: Number(rec.get('key_version') || 0),
              author: authorId,
            }
          : null
      var url = '/chat/' + roomId

      var mutedMap = {}
      try {
        var prefs = $app.findRecordsByFilter(
          'chat_room_prefs',
          'room = {:room} && muted = true',
          '',
          500,
          0,
          { room: roomId },
        )
        for (var m = 0; m < (prefs || []).length; m++) {
          var mutedUid = String(prefs[m].get('user') || '')
          if (mutedUid) mutedMap[mutedUid] = true
        }
      } catch (_e) {
        /* ignore */
      }

      var recipientIds = []
      var addRecipient = function (uid) {
        if (!uid || uid === authorId) return
        if (mutedMap[uid]) return
        if (recipientIds.indexOf(uid) === -1) recipientIds.push(uid)
      }

      if (roomType === 'direct') {
        var dmMembers = helpers.readStringArrayField(room, 'dm_participants')
        for (var d = 0; d < dmMembers.length; d++) {
          addRecipient(dmMembers[d])
        }
      } else {
        try {
          if (roomGroupIds.length > 0) {
            for (var gi = 0; gi < roomGroupIds.length; gi++) {
              var partsG = $app.findRecordsByFilter(
                'participants',
                'pilgrimage = {:pg} && group = {:grp} && status != "cancelled" && user != ""',
                '',
                0,
                0,
                { pg: pgId, grp: roomGroupIds[gi] },
              )
              for (var pi = 0; pi < (partsG || []).length; pi++) {
                try {
                  addRecipient(String(partsG[pi].get('user') || ''))
                } catch (_e) {
                  /* ignore */
                }
              }
            }
          } else {
            var parts = $app.findRecordsByFilter(
              'participants',
              'pilgrimage = {:pg} && status != "cancelled" && user != ""',
              '',
              0,
              0,
              { pg: pgId },
            )
            for (var i = 0; i < (parts || []).length; i++) {
              try {
                addRecipient(String(parts[i].get('user') || ''))
              } catch (_e) {
                /* ignore */
              }
            }
          }
        } catch (_e) {
          /* ignore */
        }

        try {
          var admins = $app.findRecordsByFilter(
            'users',
            '(role = "admin" && assigned_pilgrimage = {:pg}) || is_superadmin = true',
            '',
            0,
            0,
            { pg: pgId },
          )
          for (var j = 0; j < (admins || []).length; j++) {
            try {
              addRecipient(String(admins[j].id || ''))
            } catch (_e) {
              /* ignore */
            }
          }
        } catch (_e) {
          /* ignore */
        }

        try {
          if (roomGroupIds.length > 0) {
            for (var gg = 0; gg < roomGroupIds.length; gg++) {
              var guardiansG = $app.findRecordsByFilter(
                'users',
                'role = "opiekun" && guardian_group = {:grp} && assigned_pilgrimage = {:pg}',
                '',
                0,
                0,
                { grp: roomGroupIds[gg], pg: pgId },
              )
              for (var kg = 0; kg < (guardiansG || []).length; kg++) {
                try {
                  addRecipient(String(guardiansG[kg].id || ''))
                } catch (_e) {
                  /* ignore */
                }
              }
            }
          } else {
            var guardians = $app.findRecordsByFilter(
              'users',
              'role = "opiekun" && assigned_pilgrimage = {:pg}',
              '',
              0,
              0,
              { pg: pgId },
            )
            for (var k = 0; k < (guardians || []).length; k++) {
              try {
                addRecipient(String(guardians[k].id || ''))
              } catch (_e) {
                /* ignore */
              }
            }
          }
        } catch (_e) {
          /* ignore */
        }
      }

      // Wykluczenia pytamy tylko o zebrane id odbiorców (ADR-0117).
      var offUsers = groupFeatures.chatOffRecipientIds($app, pgId, recipientIds)
      recipientIds = recipientIds.filter(function (uid) {
        return !offUsers[uid]
      })

      if (recipientIds.length > 0) {
        var outboxCol = $app.findCollectionByNameOrId('chat_push_outbox')
        for (var r = 0; r < recipientIds.length; r++) {
          try {
            var mentioned = mentionAll || mentionList.indexOf(recipientIds[r]) !== -1
            var row = new Record(outboxCol, {
              user: recipientIds[r],
              room: roomId,
              title: (mentioned ? 'Wzmianka: ' + roomName : roomName).slice(0, 200),
              body: mentioned ? ('Nowa wzmianka w ' + roomName).slice(0, 500) : shortBody,
              url: url,
              attempts: 0,
            })
            row.set('message', String(rec.id))
            if (mentioned && cipherPreview) row.set('cipher_preview', cipherPreview)
            $app.save(row)
          } catch (_e) {
            /* ignore */
          }
        }
      }
    } catch (_e) {
      try {
        $app.logger().error('chat_push_enqueue_failed')
      } catch (_e2) {
        /* ignore */
      }
    }
  } catch (_e) {
    /* ignore */
  }
}, 'chat_messages')
