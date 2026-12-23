// ADR-0023 pkt 5: serwer sam wylicza `search_text` i `content_length` przy każdym zapisie
// pieśni i modlitwy (panel, import, batch). Wartości od klienta są nadpisywane.
onRecordCreate(
  (e) => {
    require(__hooks + '/lib/contentSearch.js').fill(e.record)
    e.next()
  },
  'songs',
  'prayers',
)

onRecordUpdate(
  (e) => {
    require(__hooks + '/lib/contentSearch.js').fill(e.record)
    e.next()
  },
  'songs',
  'prayers',
)
