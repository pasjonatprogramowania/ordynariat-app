// Uzupełnia `search_text` i `content_length` w istniejących pieśniach i modlitwach (#802).
// Kod jest powtórzony z apps/api/hooks/lib/contentSearch.js, bo migracja nie może się zmienić
// razem z hakiem. Zapis przez SQL nie rusza `updated`, po którym panel wykrywa konflikt edycji.
migrate(
  (app) => {
    function jsonArray(text) {
      try {
        var parsed = JSON.parse(text)
        return Array.isArray(parsed) ? parsed : []
      } catch {
        return []
      }
    }

    // Pieśń: tytuł, kategoria, tagi i wersy. Modlitwa: tytuł, kategoria i treść.
    function contentFields(record) {
      var texts = jsonArray(record.getString('lines')).map(function (line) {
        return line && typeof line.text === 'string' ? line.text : ''
      })
      texts.push(record.getString('body'))
      var search = [record.getString('title'), record.getString('category')]
        .concat(jsonArray(record.getString('tags')), texts)
        .filter(function (part) {
          return typeof part === 'string'
        })
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/ł/g, 'l')
      return {
        // Limit pola w bazie: dłuższy tekst jest ucinany, a nie odrzucany.
        search_text: search.slice(0, 50000),
        content_length: texts.join('').length,
      }
    }

    for (const collection of ['songs', 'prayers']) {
      const records = app.findAllRecords(collection)
      let updated = 0
      for (const record of records) {
        const fields = contentFields(record)
        if (
          record.getString('search_text') === fields.search_text &&
          record.getInt('content_length') === fields.content_length
        )
          continue
        app
          .db()
          .newQuery(
            `UPDATE ${collection} SET search_text = {:text}, content_length = {:length} WHERE id = {:id}`,
          )
          .bind({ text: fields.search_text, length: fields.content_length, id: record.id })
          .execute()
        updated += 1
      }
      // eslint-disable-next-line no-console -- postęp migracji w logu serwera (README migracji, pkt 6)
      console.log(`[migracja] ${collection}: uzupełniono ${updated} z ${records.length}`)
    }
  },
  // Cofnięcie nic nie robi: wartości wynikają z treści rekordu.
  () => {},
)
