// Opinia z ankiety (source = anonymous_survey) jest przyjmowana tylko od
// zalogowanego użytkownika i tylko wtedy, gdy administrator włączył ją
// w rekordzie `feedback_settings` (ADR-0025).
//
// UI sprawdza login i flagę przed pokazaniem formularza, ale publiczny
// createRule kolekcji `feedback` pozwala wysłać żądanie z pominięciem UI -
// dlatego obie bramki muszą być także po stronie serwera. Zgłoszenia błędów
// w pieśniach (source = song_report) pozostają publiczne i nie są objęte
// przełącznikiem.
//
// JSVM: wszystko wewnątrz callbacka; brak rekordu albo błąd odczytu traktujemy
// jak wyłączone (fail-closed). `ForbiddenError` rzuca w JSVM TypeError,
// sprawdzony konstruktor to ApiError(403, ...).
onRecordCreateRequest((e) => {
  let source = ''
  try {
    source = String(e.record.get('source') || '')
  } catch (err) {}
  if (source !== 'anonymous_survey') {
    e.next()
    return
  }

  let auth = e.auth || null
  if (!auth) {
    try {
      const info = e.requestInfo()
      auth = (info && info.auth) || null
    } catch (err) {
      auth = null
    }
  }
  if (!auth) {
    throw new ApiError(401, 'Zaloguj się, aby dodać opinię.')
  }

  let enabled = false
  try {
    const rows = $app.findRecordsByFilter('feedback_settings', 'anonymous_enabled = true', '', 1, 0)
    enabled = rows && rows.length > 0
  } catch (err) {
    enabled = false
  }
  if (!enabled) {
    throw new ApiError(403, 'Anonimowa opinia jest wyłączona.')
  }
  e.next()
}, 'feedback')
