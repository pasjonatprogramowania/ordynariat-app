/**
 * Metryki STT: WER/CER z normalizacją oraz WER terminów glosariusza (issue #596, część B).
 */
import { normalizeWords, wordErrorRate } from './lib.mjs'

/** Normalizacja do CER: małe litery, bez interpunkcji i białych znaków. */
export function normalizeChars(text) {
  return [
    ...(text
      .toLowerCase()
      .normalize('NFC')
      .match(/[\p{L}\p{N}]/gu) ?? []),
  ]
}

/** Character Error Rate = odległość Levenshteina na znakach / liczba znaków referencji. */
export function charErrorRate(reference, hypothesis) {
  const ref = normalizeChars(reference)
  const hyp = normalizeChars(hypothesis)
  if (ref.length === 0) return hyp.length === 0 ? 0 : 1
  let prev = Array.from({ length: hyp.length + 1 }, (_, j) => j)
  for (let i = 1; i <= ref.length; i += 1) {
    const cur = [i]
    for (let j = 1; j <= hyp.length; j += 1) {
      const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
    }
    prev = cur
  }
  return prev[hyp.length] / ref.length
}

/** Słowa objęte wystąpieniami haseł glosariusza (w kolejności tekstu). */
function coveredWords(words, termWords) {
  const out = []
  for (let i = 0; i < words.length; i += 1) {
    for (const term of termWords) {
      if (term.length && term.every((w, k) => words[i + k] === w)) {
        out.push(...term)
        i += term.length - 1
        break
      }
    }
  }
  return out
}

/**
 * WER terminów: Levenshtein na słowach haseł glosariusza obecnych w referencji.
 * Wystąpienia terminów w hipotezie wyznacza ta sama funkcja co w referencji
 * (pełne sekwencje terminów na kolejnych słowach) — bez łapania słów spoza terminów.
 * Zwraca `null`, gdy referencja nie zawiera żadnego terminu.
 */
export function termErrorRate(reference, hypothesis, terms) {
  const refWords = normalizeWords(reference)
  const hypWords = normalizeWords(hypothesis)
  const termWords = terms.map(normalizeWords).filter((t) => t.length > 0)
  const refMatched = termWords.filter((term) => coveredWords(refWords, [term]).length > 0)
  const refCovered = coveredWords(refWords, refMatched)
  if (refCovered.length === 0) return null
  const hypCovered = coveredWords(hypWords, refMatched)
  return wordErrorRate(refCovered.join(' '), hypCovered.join(' '))
}
