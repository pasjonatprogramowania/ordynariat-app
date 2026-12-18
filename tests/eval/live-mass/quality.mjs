/**
 * Testy poprawności tłumaczenia jako czyste funkcje (issue #596, część C):
 * brak preambuły modelu, zachowane liczby, odpowiedź po polsku, brak pominięć zdań.
 */

const PREAMBLE =
  /^\s*(?:oto\s+tłumaczenie|tłumaczenie\s*:|here\s+(?:is|are)|here's|translation\s*:|sure[,!]?\s)/iu

/** Czy tłumaczenie zaczyna się od dopisku modelu („Oto tłumaczenie…”, „Here is…”). */
export function hasPreamble(text) {
  return PREAMBLE.test(text)
}

/** Liczby z tekstu jako multizbiór tokenów (separator dziesiętny/cyfry). */
function numbers(text) {
  return (text.match(/\d{1,3}(?:[ \u00A0\u202F]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/g) ?? []).map((n) =>
    n.replace(/[ \u00A0\u202F]/g, '').replace(',', '.'),
  )
}

/** Czy każda liczba z tekstu źródłowego występuje w tłumaczeniu (z krotnością). */
export function numbersPreserved(source, translation) {
  const pool = new Map()
  for (const n of numbers(translation)) pool.set(n, (pool.get(n) ?? 0) + 1)
  for (const n of numbers(source)) {
    const count = pool.get(n) ?? 0
    if (count === 0) return false
    pool.set(n, count - 1)
  }
  return true
}

const POLISH_STOPWORDS = new Set([
  'się',
  'nie',
  'do',
  'na',
  'że',
  'jest',
  'są',
  'pan',
  'pani',
  'pana',
  'panu',
  'panem',
  'od',
  'po',
  'dla',
  'przez',
  'jak',
  'który',
  'która',
  'które',
  'ale',
  'oraz',
  'będzie',
  'być',
  'tym',
  'tego',
  'tej',
  'jego',
  'jej',
  'ich',
  'tylko',
  'już',
  'tak',
  'bardzo',
  'proszę',
  'bracia',
  'siostry',
  'wami',
  'nami',
  'amen',
  'chwała',
  'bogu',
  'duch',
  'święty',
  'ewangelia',
  'ewangelii',
])

/** Udział słów z polskimi znakami lub typowymi polskimi słowami (0–1). */
export function polishScore(text) {
  const words = text.toLowerCase().match(/[\p{L}]+/gu) ?? []
  if (words.length === 0) return 0
  const hits = words.filter((w) => /[ąćęłńóśźż]/.test(w) || POLISH_STOPWORDS.has(w)).length
  return hits / words.length
}

/** Heurystyka: tekst wygląda na polski (próg udziału polskich słów/znaków). */
export function isPolish(text, minScore = 0.2) {
  return polishScore(text) > 0 && polishScore(text) >= minScore
}

/** Liczba zdań (końcówki zdań: `.`, `!`, `?`, `…` przed spacą/końcem tekstu). */
export function sentenceCount(text) {
  const matches = text.match(/[.!?…](?=\s|$)/g) ?? []
  if (matches.length > 0) return matches.length
  return text.trim().length > 0 ? 1 : 0
}

/** Stosunek liczby zdań tłumaczenia do referencji (1 = tyle samo zdań). */
export function sentenceRatio(source, translation) {
  const ref = sentenceCount(source)
  const hyp = sentenceCount(translation)
  if (ref === 0) return hyp === 0 ? 1 : 0
  return hyp / ref
}
