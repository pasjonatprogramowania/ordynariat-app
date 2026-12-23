// Idempotencja zapisów offline (kolejka `X-Idempotency-Key`).
//
// Klucz jest unikalny per właściciel i zapisywany PRZED utworzeniem rekordu.
// Ponowienie po utracie odpowiedzi dostaje 200 z id istniejącego rekordu
// (gdy record_id jest znany) albo 409; klient kolejki traktuje 409 jako
// ponowienie z tym samym kluczem (czeka i próbuje dalej), nie jako sukces.
// Jeśli e.next() zawiedzie, klucz jest usuwany, żeby ponowienie mogło spróbować od nowa.
console.log('HOOKLOAD idempotency.pb.js')

onRecordCreateRequest(
  (e) => {
    const info = e.requestInfo()
    const headers = (info && info.headers) || {}
    let key = ''
    for (const name in headers) {
      if (String(name).toLowerCase().replace(/-/g, '_') === 'x_idempotency_key') {
        key = String(headers[name] || '').trim()
        break
      }
    }
    if (!key || key.length > 200) {
      e.next()
      return
    }
    const auth = e.auth || (info && info.auth) || null
    const owner = auth ? String(auth.id || '') : 'anon'
    const collection = String((e.collection && (e.collection.name || e.collection)) || '')
    const existing = $app.findRecordsByFilter(
      'idempotency_keys',
      'owner = {:owner} && collection = {:collection} && key = {:key}',
      '',
      1,
      0,
      { owner: owner, collection: collection, key: key },
    )
    if (existing && existing.length > 0) {
      // Ponowienie po utracie odpowiedzi: oddaj id istniejącego rekordu,
      // żeby klient mógł dokończyć operację (np. ankieta -> wiadomość).
      const existingRecordId = String((existing[0] && existing[0].get('record_id')) || '')
      if (existingRecordId) {
        e.json(200, { id: existingRecordId })
        return
      }
      throw new ApiError(409, 'Zapis został już wykonany (idempotencja).')
    }
    const col = $app.findCollectionByNameOrId('idempotency_keys')
    const row = new Record(col, { owner: owner, key: key, collection: collection, record_id: '' })
    $app.save(row)
    try {
      e.next()
    } catch (err) {
      try {
        $app.delete(row)
      } catch (cleanupErr) {}
      throw err
    }
    try {
      row.set('record_id', String((e.record && e.record.id) || ''))
      $app.save(row)
    } catch (saveErr) {}
  },
  'participants',
  'chat_messages',
  'chat_polls',
  'chat_reactions',
  'chat_poll_votes',
)
