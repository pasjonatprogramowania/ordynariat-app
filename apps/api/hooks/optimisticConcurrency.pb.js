// A-15: wykrywanie konfliktu edycji administracyjnej na wielu urządzeniach.
//
// Klient panelu wysyła `X-Expected-Updated-At` z wartością `updated`, którą
// widział przy otwarciu formularza. Hook porównuje ją z bieżącym rekordem
// w bazie PRZED zapisem; niezgodność kończy się 409 i nie zmienia danych.
// Żądania bez nagłówka zachowują dotychczasowe zachowanie (aplikacja pielgrzyma).
//
// ponytail: okno TOCTOU — `e.next()` oddaje sterę do PocketBase (Go), a commit
// jest asynchroniczny, więc idealnie równoległe PATCH-e z tą samą wersją mogą
// oba przejść (lost update). Atomowy CAS wymaga warunkowego UPDATE w SQLite,
// którego JSVM hooków PB 0.40 nie udostępnia — decyzja i zakres:
// docs/backlog/zadania/Z-26.md. Test integracyjny aseruert spójność stanu
// końcowego, sekwencyjny stale-write → 409 jest osobnym testem wyżej.
//
// Wszystko wewnątrz callbacku - JSVM 0.40 nie widzi deklaracji z góry pliku
// i nie utrzymuje domknięć fabryk handlerów (patrz participantsValidate.pb.js).
onRecordUpdateRequest(
  (e) => {
    const expected = (() => {
      let headers = null
      try {
        headers = e.requestInfo().headers || null
      } catch (err) {
        return ''
      }
      if (!headers) return ''
      for (const key in headers) {
        // JSVM normalizuje nazwy nagłówków do snake_case (`x_expected_updated_at`).
        if (String(key).toLowerCase().replace(/-/g, '_') === 'x_expected_updated_at') {
          return String(headers[key] || '').trim()
        }
      }
      return ''
    })()

    if (!expected) {
      e.next()
      return
    }

    const id = String((e.record && e.record.id) || '')
    let collection = String((e.collection && (e.collection.name || e.collection)) || '')
    if (!collection) {
      try {
        collection = String(e.record.collection().name || '')
      } catch (err) {
        collection = ''
      }
    }
    if (!id || !collection) {
      e.next()
      return
    }

    let current = null
    try {
      current = $app.findRecordById(collection, id)
    } catch (err) {
      // Rekordu nie ma - właściwą odpowiedź (404) zwróci dalszy handler PocketBase.
      e.next()
      return
    }

    const actual = String(current.get('updated') || '').trim()
    if (!actual) {
      e.next()
      return
    }

    // PocketBase zwraca daty z odstępem, ale klient może wysłać wariant ISO z `T`.
    const normalize = (value) =>
      String(value || '')
        .replace('T', ' ')
        .trim()
    const sameVersion = (() => {
      if (normalize(actual) === normalize(expected)) return true
      const a = Date.parse(actual)
      const b = Date.parse(expected)
      return !isNaN(a) && !isNaN(b) && a === b
    })()
    if (!sameVersion) {
      throw new ApiError(409, 'Rekord zmienił się na innym urządzeniu. Odśwież dane i spróbuj ponownie.')
    }

    e.next()
  },
  'participants',
  'pilgrimages',
  'groups',
  'users',
  'songs',
  'prayers',
  'plan_days',
  'events',
  'map_points',
  'map_routes',
  'news',
  'people',
  'pilgrimage_documents',
  'recordings',
  'recording_categories',
  'drive_links',
)
