/**
 * Lekka walidacja katalogu generowanego z plików źródłowych (ADR-0022).
 *
 * Nie sprawdza słownika chwytów `chords.json`: pieśni ze źródła zawierają
 * akordy, dla których nie mamy diagramu, a UI pokazuje wtedy etykietę tekstową.
 * Walidacja redakcyjna `catalog.json` nadal należy do `npm run content:validate`.
 */

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

const isText = (value) => typeof value === 'string' && value.trim().length > 0

const isHttpUrl = (value) => {
  if (!isText(value)) return false
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

export function validateGeneratedCatalog(catalog) {
  const errors = []
  const counts = { song: 0, prayer: 0, published: 0 }
  if (!catalog || typeof catalog !== 'object' || !Array.isArray(catalog.items)) {
    return { ok: false, errors: ['items: oczekiwano tablicy'], counts }
  }

  const seen = new Set()
  catalog.items.forEach((item, index) => {
    const label = `items[${index}]${item?.slug ? ` (${item.slug})` : ''}`
    if (!item || typeof item !== 'object') {
      errors.push(`${label}: oczekiwano obiektu`)
      return
    }
    if (item.item_type !== 'song' && item.item_type !== 'prayer') {
      errors.push(`${label}: item_type musi być song albo prayer`)
      return
    }
    counts[item.item_type] += 1
    if (!isText(item.title) || item.title.length > 200) {
      errors.push(`${label}: title wymagane (max 200)`)
    }
    if (typeof item.slug !== 'string' || !SLUG.test(item.slug) || item.slug.length > 120) {
      errors.push(`${label}: slug musi być kebab-case (max 120)`)
    }
    const key = `${item.item_type}:${item.slug}`
    if (seen.has(key)) errors.push(`${label}: duplikat ${key}`)
    seen.add(key)

    if (item.item_type === 'song') {
      if (!Array.isArray(item.lines) || item.lines.length === 0) {
        errors.push(`${label}: lines wymagane`)
      } else {
        let textLines = 0
        item.lines.forEach((line, lineIndex) => {
          if (typeof line?.text !== 'string' || typeof line?.chords !== 'string') {
            errors.push(`${label}: lines[${lineIndex}] wymaga text i chords`)
            return
          }
          if (line.text.trim()) textLines += 1
          for (const token of line.chords.split(/\s+/).filter(Boolean)) {
            if (token.length > 12) errors.push(`${label}: lines[${lineIndex}].chords: "${token}"`)
          }
        })
        if (textLines === 0) errors.push(`${label}: lines bez tekstu`)
      }
    } else {
      if (!isText(item.body)) errors.push(`${label}: body wymagane`)
      if (typeof item.body === 'string' && /<[^>]*>/.test(item.body)) {
        errors.push(`${label}: body nie może zawierać HTML`)
      }
      if (typeof item.body === 'string' && item.body.length > 50000) {
        errors.push(`${label}: body przekracza 50000 znaków`)
      }
    }

    if (item.is_published !== true) return
    counts.published += 1
    if (item.review_status !== 'approved') errors.push(`${label}: publikacja wymaga approved`)
    if (!isText(item.source_name)) errors.push(`${label}: source_name wymagane`)
    if (!isHttpUrl(item.source_url)) errors.push(`${label}: source_url wymagane (http/https)`)
    if (!ISO_DATE.test(String(item.source_accessed_at ?? ''))) {
      errors.push(`${label}: source_accessed_at wymagane (RRRR-MM-DD)`)
    }
    if (!ISO_DATE.test(String(item.verified_at ?? ''))) {
      errors.push(`${label}: verified_at wymagane (RRRR-MM-DD)`)
    }
    if (!isText(item.verified_by)) errors.push(`${label}: verified_by wymagane`)
  })

  return { ok: errors.length === 0, errors, counts }
}
