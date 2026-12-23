// Tekst do wyszukiwania i długość treści (ADR-0023 pkt 5), jak w apps/api/content/import.mjs.
function jsonArray(text) {
  try {
    var parsed = JSON.parse(text)
    return Array.isArray(parsed) ? parsed : []
  } catch (_e) {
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

module.exports = {
  contentFields: contentFields,
  fill: function (record) {
    var fields = contentFields(record)
    record.set('search_text', fields.search_text)
    record.set('content_length', fields.content_length)
  },
}
