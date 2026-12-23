// Idempotencja zapisów offline (nagłówek X-Idempotency-Key).
//
// Wspólna logika hooków create: PIERWSZY hook żądania (w dowolnym pliku) rezerwuje
// klucz i opakowuje resztę łańcucha, więc kolejność ładowania hooków nie zamienia
// ponowienia w 400. Kolejne hooki tego samego żądania tylko wykonują swoją część
// (znacznik na rekordzie).
//
// Id rekordu wybieramy PRZED zapisem i trzymamy w wierszu klucza jako `pending:<id>`;
// po udanym zapisie wiersz dostaje samo `<id>`. Samo id znaczy "zakończone":
// zawsze 200 z tym id, także gdy rekord już skasowano (nie odtwarzamy danych).
// `pending:` jako jedyne sprawdza rekord: jest -> 200, nie ma -> dokańczamy zapis.
// Nieudana próba zostawia `pending:` (retencja 7 dni) - nigdy nie kasuje wiersza.
//
// Osoba bez konta: bez rezerwacji. Id rekordu wynika z klucza, a wiersz powstaje po zapisie,
// więc odrzucone formularze z losowymi kluczami nie zapełniają bazy.
//
// Guard rejestrują pliki hooków kolekcji (chatMessages, chatPolls, chatPollVotes,
// chatReactions, participantsValidate) oraz groupFeatures.pb.js.
//
// Właściciel klucza jest zawsze w filtrze wiersza: klucz jednego użytkownika
// nie odsłania ani nie dotyka rekordu innego.
'use strict'

var KEY_HEADER = 'x_idempotency_key'
var KEY_MAX_LENGTH = 200
var ID_LENGTH = 15
var ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'
var CONFLICT_MESSAGE = 'Zapis został już wykonany (idempotencja).'
var PENDING_PREFIX = 'pending:'
var ANONYMOUS = 'anon'
// Znacznik na e.record (setRaw/getRaw): RequestEvent 0.40.5 nie ma własnego magazynu,
// a rekord Go jest ten sam przez cały łańcuch hooków, także w różnych runtime'ach JSVM.
var GUARD_MARK = '_idempotency_guarded'

function headerKey(info) {
  var headers = (info && info.headers) || {}
  for (var name in headers) {
    if (String(name).toLowerCase().replace(/-/g, '_') !== KEY_HEADER) continue
    var value = String(headers[name] || '').trim()
    return value.length > KEY_MAX_LENGTH ? '' : value
  }
  return ''
}

function ownerOf(e, info) {
  var auth = e.auth || (info && info.auth) || null
  return auth ? String(auth.id || '') : ANONYMOUS
}

function collectionOf(e) {
  return String((e.collection && (e.collection.name || e.collection)) || '')
}

function isMarked(e) {
  try {
    return !!(e.record && typeof e.record.getRaw === 'function' && e.record.getRaw(GUARD_MARK))
  } catch (_e) {
    return false
  }
}

function mark(e) {
  try {
    if (e.record && typeof e.record.setRaw === 'function') e.record.setRaw(GUARD_MARK, true)
  } catch (_e) {}
}

// W /api/batch całe żądanie to jedna transakcja: 200 z haczyka byłoby kłamstwem po rollbacku.
function isBatch() {
  try {
    return typeof $app.isTransactional === 'function' && !!$app.isTransactional()
  } catch (_e) {
    return false
  }
}

function findKeyRow(owner, collection, key) {
  var rows = $app.findRecordsByFilter(
    'idempotency_keys',
    'owner = {:owner} && collection = {:collection} && key = {:key}',
    '',
    1,
    0,
    { owner: owner, collection: collection, key: key },
  )
  return rows && rows.length ? rows[0] : null
}

function findRecord(collection, id) {
  if (!collection || !id) return null
  try {
    return $app.findRecordById(collection, id)
  } catch (_e) {
    return null
  }
}

function newId() {
  return $security.randomStringWithAlphabet(ID_LENGTH, ID_ALPHABET)
}

// Id od klienta zostaje (odpowiedzialność klienta), brak id = losowy poprawny id.
function idFor(e) {
  return String((e.record && e.record.id) || '') || newId()
}

function setRecordId(e, id) {
  e.record.id = id
}

function storePlain(row, id) {
  try {
    row.set('record_id', id)
    $app.save(row)
    return true
  } catch (_e) {
    // Zostaje `pending:`: następna próba znajdzie rekord i naprawi wiersz.
    return false
  }
}

function answerCompleted(e, row, id) {
  storePlain(row, id)
  try {
    e.json(200, { id: id })
  } catch (_e) {}
}

function createGuarded(e, row, id, run) {
  var collection = collectionOf(e)
  try {
    run()
  } catch (err) {
    // Rekord już istnieje (np. równoległe żądanie zdążyło zapisać): odpowiadamy jego id
    // niezależnie od rodzaju błędu. W /api/batch 200 z haczyka byłoby kłamstwem po rollbacku.
    if (!isBatch() && findRecord(collection, id)) {
      answerCompleted(e, row, id)
      return
    }
    // Wiersz klucza (konto) zostaje `pending:`: ponowienie dokończy ten sam rekord, a retencja
    // (7 dni) go usunie. Kasowanie oddałoby klucz równoległemu żądaniu.
    throw err
  }
  if (findRecord(collection, id)) storePlain(row, id)
}

function continueStored(e, row, run) {
  var collection = collectionOf(e)
  var stored = String(row.get('record_id') || '')
  if (!stored) {
    // Stary wiersz z poprzedniej wersji: mógł już mieć rekord, którego id nie znamy.
    throw new ApiError(409, CONFLICT_MESSAGE)
  }
  if (stored.indexOf(PENDING_PREFIX) !== 0) {
    // Zakończone: 200 także po skasowaniu rekordu (nie wskrzeszamy danych).
    try {
      e.json(200, { id: stored })
    } catch (_e) {}
    return
  }
  var id = stored.slice(PENDING_PREFIX.length)
  if (!id) throw new ApiError(409, CONFLICT_MESSAGE)
  if (findRecord(collection, id)) {
    answerCompleted(e, row, id)
    return
  }
  setRecordId(e, id)
  createGuarded(e, row, id, run)
}

// Ponowienie i równoległe żądanie z tym samym kluczem dostają to samo id, więc drugi zapis
// nie przejdzie, a odpowiedzią jest istniejący rekord.
function guardAnonymous(e, collection, key, run) {
  var id = String($security.sha256(collection + ':' + key)).slice(0, ID_LENGTH)
  var row = new Record($app.findCollectionByNameOrId('idempotency_keys'), {
    owner: ANONYMOUS,
    key: key,
    collection: collection,
  })
  if (findRecord(collection, id)) {
    answerCompleted(e, row, id)
    return
  }
  setRecordId(e, id)
  createGuarded(e, row, id, run)
}

// Opakowuje część hooka: rezerwacja klucza + cały łańcuch e.next() pod jednym guardem.
function guard(e, info, run) {
  var method = info && info.method ? String(info.method).toUpperCase() : ''
  if (method && method !== 'POST') return run()
  var key = headerKey(info)
  if (!key || isMarked(e)) return run()
  mark(e)

  var owner = ownerOf(e, info)
  var collection = collectionOf(e)
  var row = findKeyRow(owner, collection, key)
  if (row) {
    continueStored(e, row, run)
    return
  }
  if (owner === ANONYMOUS) {
    guardAnonymous(e, collection, key, run)
    return
  }

  var id = idFor(e)
  // Id klienta należy do istniejącego rekordu: nie zakładamy klucza i nie przejmujemy
  // cudzego rekordu - żądanie kończy się dotychczasowym błędem.
  if (findRecord(collection, id)) {
    run()
    return
  }
  var created = new Record($app.findCollectionByNameOrId('idempotency_keys'), {
    owner: owner,
    key: key,
    collection: collection,
    record_id: PENDING_PREFIX + id,
  })
  try {
    $app.save(created)
  } catch (saveErr) {
    // Równoległe żądanie z tym samym kluczem wygrało wyścig: używamy jego wiersza.
    var raced = findKeyRow(owner, collection, key)
    if (!raced) throw saveErr
    continueStored(e, raced, run)
    return
  }
  setRecordId(e, id)
  createGuarded(e, created, id, run)
}

module.exports = { guard: guard }
