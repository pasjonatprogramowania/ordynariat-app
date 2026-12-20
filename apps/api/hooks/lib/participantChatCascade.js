'use strict'

// #525 / ADR-0063: kaskada danych czatu przy twardym usunięciu uczestnika.
// Wywoływane wyłącznie wewnątrz $app.runInTransaction (txApp), żeby usunięcie
// uczestnika, czatu i konta było atomowe. Błędy celowo lecą do transakcji.

function findRecords(txApp, collection, filter, params) {
  var rows = txApp.findRecordsByFilter(collection, filter, '', 0, 0, params || {})
  return rows || []
}

function deleteAll(txApp, collection, filter, params) {
  var rows = findRecords(txApp, collection, filter, params)
  for (var i = 0; i < rows.length; i++) txApp.delete(rows[i])
}

function cascadeUserChatData(txApp, userId, actorId, nowIso) {
  var uid = String(userId || '')
  if (!uid) return
  var now = String(nowIso || new Date().toISOString())

  // deleted_by to relacja do users; konto superusera nie jest rekordem users.
  var deletedBy = ''
  if (actorId) {
    try {
      txApp.findRecordById('users', String(actorId))
      deletedBy = String(actorId)
    } catch (_e) {}
  }

  // 1. Wiadomości autora: nagrobek + archiwum szyfrogramu (ADR-0063).
  // Wiadomości systemowe zostają (ślad zdarzeń); relację author czyści
  // PocketBase przy usunięciu konta (migracja 1751010400, pole opcjonalne).
  var messages = findRecords(txApp, 'chat_messages', 'author = {:user}', { user: uid })
  for (var m = 0; m < messages.length; m++) {
    var msg = messages[m]
    if (String(msg.get('system_kind') || '') || String(msg.get('type') || '') === 'system') continue
    if (String(msg.get('deleted_at') || '')) continue
    var msgId = String(msg.get('id') || '')
    var cipher = String(msg.get('ciphertext') || '')
    if (cipher) {
      txApp.save(
        new Record(txApp.findCollectionByNameOrId('chat_message_archive'), {
          message: msgId,
          ciphertext: cipher,
          iv: String(msg.get('iv') || ''),
          key_version: Number(msg.get('key_version') || 0),
        }),
      )
    }
    msg.set('deleted_at', now)
    msg.set('deleted_by', deletedBy)
    msg.set('body', '')
    msg.set('ciphertext', '')
    msg.set('iv', '')
    msg.set('link_urls', [])
    msg.set('reply_preview', '')
    txApp.save(msg)

    // Niewysłane powiadomienia z podglądem szyfrogramu znikają z wiadomością.
    deleteAll(txApp, 'chat_push_outbox', 'message = {:id}', { id: msgId })
    // Przypięcia z kopią treści wiadomości znikają razem z nią.
    deleteAll(txApp, 'chat_pins', 'message = {:id}', { id: msgId })

    // Ankieta usuniętej wiadomości: jawne pytanie/opcje czyścimy, głosy kasujemy, ankietę zamykamy.
    var pollId = String(msg.get('poll') || '')
    if (pollId) {
      deleteAll(txApp, 'chat_poll_votes', 'poll = {:id}', { id: pollId })
      var msgPoll = null
      try {
        msgPoll = txApp.findRecordById('chat_polls', pollId)
      } catch (_e) {
        msgPoll = null
      }
      if (msgPoll) {
        msgPoll.set('question', '')
        msgPoll.set('options', [])
        msgPoll.set('closes_at', now)
        txApp.saveNoValidate(msgPoll)
      }
    }

    // Dawne odpowiedzi jawne trzymają kopię cytatu rodzica.
    var replies = findRecords(txApp, 'chat_messages', 'reply_to = {:id} && reply_preview != ""', {
      id: msgId,
    })
    for (var r = 0; r < replies.length; r++) {
      replies[r].set('reply_preview', '')
      txApp.save(replies[r])
    }
  }

  // 2. Reakcje i głosy autora.
  deleteAll(txApp, 'chat_reactions', 'user = {:user}', { user: uid })
  deleteAll(txApp, 'chat_poll_votes', 'user = {:user}', { user: uid })

  // 3. Ankiety autora (głosy innych na nie kasuje kaskada relacji `poll`).
  deleteAll(txApp, 'chat_polls', 'author = {:user}', { user: uid })

  // 4. Przypięcia autorstwa uczestnika (wymagana relacja `author`).
  deleteAll(txApp, 'chat_pins', 'author = {:user}', { user: uid })

  // 5. Sprawdzanie obecności w czacie (decyzja właściciela 2026-12-15: kaskada, bez anonimizacji).
  // Najpierw tokeny QR utworzone przez użytkownika, potem sprawdzenia obecności
  // (ich usunięcie kaskadowo kasuje pozostałe tokeny i wpisy przez relację `check`).
  deleteAll(txApp, 'chat_attendance_tokens', 'created_by = {:user}', { user: uid })
  deleteAll(txApp, 'chat_attendance_checks', 'created_by = {:user}', { user: uid })
  deleteAll(txApp, 'chat_attendance_entries', 'user = {:user}', { user: uid })
}

module.exports = { cascadeUserChatData }
