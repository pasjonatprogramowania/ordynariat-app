/**
 * Ocena czytelności wyniku OCR (ADR-0061): czy tekst nadaje się do tłumaczenia.
 *
 * Dwa niezależne sygnały, bo każdy z osobna zawodzi:
 * - pewność silnika OCR (`textItems[].confidence`), gdy jest dostępna;
 * - heurystyka tekstu: odsetek słów funkcyjnych języka (w czytelnym tekście 20–50%)
 *   i odsetek „śmieciowych” tokenów (cyfry w środku słowa, brak samogłosek).
 * Progi skalibrowane na `tests/eval/translation/data` (druk i pismo odręczne, fr/en/pl).
 */
import type { TranslatorLangCode } from './translator.js'

export type OcrQualityLevel = 'good' | 'poor' | 'unreadable'
export type OcrQualityReason = 'few-function-words' | 'garbage-tokens' | 'low-confidence' | 'wrong-script'

export interface OcrQuality {
  level: OcrQualityLevel
  reasons: OcrQualityReason[]
  wordCount: number
  functionWordRate: number
  garbageRate: number
  meanConfidence: number | null
}

// Tylko języki pielgrzymek; dla pozostałych ocena opiera się na cyfrach w słowach i pewności OCR.
const FUNCTION_WORDS: Partial<Record<TranslatorLangCode, ReadonlySet<string>>> = {
  fr: new Set(
    'le la les de des du un une et à au aux en est que qui dans pour par sur pas ne il elle on son sa ses ce cette avec plus se nous vous je'.split(
      ' ',
    ),
  ),
  pl: new Set(
    'i w z na do się nie to że jest o od po a jak ale co tak był była było przez dla już go jego jej ich tylko pan we ze za'.split(
      ' ',
    ),
  ),
  en: new Set(
    'the of and to a in is was that he his it with as for on at by not be had i you she her which from this have'.split(
      ' ',
    ),
  ),
  de: new Set(
    'der die das und zu den in ist nicht von mit sich des auf ein eine dem für er sie es auch an'.split(' '),
  ),
  it: new Set('il la di e che un una in per non è del della le si con da al lo gli ma come più'.split(' ')),
  es: new Set('el la de y que en un una los las por con no es se del para al lo como más su'.split(' ')),
  uk: new Set('і в на з що не до це як та він вона за по від ми ви'.split(' ')),
}

// Formy elidowane fr/it przed apostrofem: l’accueil, d’un, qu’il, dell’anno.
const ELISIONS: ReadonlySet<string> = new Set([
  'l',
  'd',
  'qu',
  'j',
  'n',
  's',
  'c',
  'm',
  't',
  'dell',
  'all',
  'nell',
  'un',
  'sull',
])

const VOWELS = /[aeiouyàâäéèêëîïôöùûüÿąęóœæаеєиіїоуюя]/i
// Legalne mieszanki cyfr i liter z tabliczek (review r2): godziny i przedziały (9h30, 9h-18h, 9:30am, 9-5pm),
// liczebniki porządkowe (1er, 3rd), kody wyjść i peronów (A4, 3B), numery (N°3, nr5), złożenia (2-osobowe)
// i skróty sklejone z godziną (godz.9:30).
const ALLOWED_ALNUM = new RegExp(
  '^(?:' +
    [
      String.raw`\d{1,2}h\d{0,2}(?:[-–]\d{1,2}h\d{0,2})?`,
      String.raw`\d{1,2}(?::\d{2})?(?:am|pm)`,
      String.raw`\d{1,2}[-–]\d{1,2}(?:am|pm)`,
      String.raw`\d+(?:er|re|e|ème|st|nd|rd|th)`,
      String.raw`n[°º]\d+|nr\.?\d+`,
      String.raw`\d+[-–]\p{L}+`,
      String.raw`\p{L}{1,6}\.\d{1,2}(?::\d{2})?`,
    ].join('|') +
    ')$',
  'iu',
)
// Kody wyjść, peronów i sal (A4, 3B, B2) piszemy wielkimi literami; małe litery z cyfrą (th3, rn4, 0f)
// to typowe pomyłki OCR pisma odręcznego (review r3), więc ta reguła nie ignoruje wielkości liter.
const SIGN_CODE = /^(?:[A-Z]{1,2}\d{1,3}|\d{1,3}[A-Z]{1,2})$/
// Jeden dziwny token to za mało, żeby zablokować tłumaczenie (krótki napis ma wtedy wysoki odsetek śmieci).
const MIN_GARBAGE_TOKENS_TO_BLOCK = 2

// Litery języków łacińskich aplikacji (nazwy własne bywają z innego z nich). OCR pisma odręcznego wstawia
// w łacinkę cyrylicę i rzadkie znaki („Foдg”, „đans”), które mają samogłoski, więc reszta heurystyki ich nie łapie.
const LATIN_LETTERS = /^[a-zàáâäæçèéêëìíîïñòóôöœùúûüÿßąćęłńśźż]+$/
const UKRAINIAN_LETTERS = /^[а-щьюяєіїґ]+$/

// Języki pisane innym pismem niż łacińskie. Silnik OCR ma tylko alfabet łaciński, więc ich zdjęcie
// daje łacińskie „podobieństwa” liter (cyrylica, grecki), które nie są tekstem.
const NON_LATIN_LANGUAGES: ReadonlySet<TranslatorLangCode> = new Set<TranslatorLangCode>([
  'ar',
  'ba',
  'be',
  'bg',
  'bn',
  'el',
  'fa',
  'gu',
  'he',
  'hi',
  'hy',
  'ja',
  'ka',
  'kk',
  'km',
  'kn',
  'ko',
  'lo',
  'mk',
  'ml',
  'mr',
  'my',
  'ne',
  'or',
  'pa',
  'ru',
  'sd',
  'si',
  'ta',
  'th',
  'uk',
  'ur',
  'yi',
  'zh',
])
const WRONG_SCRIPT_LATIN_SHARE = 0.5
// Długi tekst bez słów funkcyjnych bywa listą lub tabelą, więc tylko ostrzegamy, i to od tej liczby słów.
const MIN_WORDS_FOR_FUNCTION_RATE = 20
const UNREADABLE_FUNCTION_RATE = 0.06
const POOR_FUNCTION_RATE = 0.15
const UNREADABLE_GARBAGE_RATE = 0.35
const POOR_GARBAGE_RATE = 0.02 // druk: ≤0,1%, pismo odręczne: 2,4–9,9% (book-eval)
const POOR_CONFIDENCE = 0.6

function isGarbageToken(token: string, lang: TranslatorLangCode): boolean {
  const core = token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
  if (!core) return false
  const hasLetter = /\p{L}/u.test(core)
  const hasDigit = /\p{N}/u.test(core)
  if (!hasLetter) return false // liczby, godziny (9:30), daty
  // Alfabet, samogłoski i znaki w słowie znamy tylko dla języków pielgrzymek: czeskie „smrt”,
  // chińskie „9点30分” i znaki diakrytyczne hindi są poprawne.
  const known = FUNCTION_WORDS[lang] !== undefined
  if (hasDigit)
    return (
      (known || /^[\p{Script=Latin}\p{N}]+$/u.test(core)) &&
      !ALLOWED_ALNUM.test(core) &&
      !SIGN_CODE.test(core)
    )
  if (!known) return false
  if (/[^\p{L}\p{N}'’\-.]/u.test(core)) return true
  const letters = core.toLowerCase().replace(/[^\p{L}]/gu, '')
  if (!LATIN_LETTERS.test(letters) && !(lang === 'uk' && UKRAINIAN_LETTERS.test(letters))) return true
  return core.length >= 4 && !VOWELS.test(core)
}

/** Ocenia wynik OCR; `confidences` w skali 0–1 (wartości > 1 traktowane jako procenty). */
export function assessOcrQuality(input: {
  text: string
  lang: TranslatorLangCode
  confidences?: readonly number[]
}): OcrQuality {
  const tokens = input.text.split(/\s+/).filter(Boolean)
  const functionWords = FUNCTION_WORDS[input.lang]
  // Mianownik: tokeny z literami (także zniekształcone). Elizja (l’, d’, qu’) liczy się tylko przed apostrofem,
  // żeby pojedyncze litery ze śmieciowego OCR („1nt3rn4t” → „t”) nie udawały słów funkcyjnych.
  let wordCount = 0
  let functionHits = 0
  let letters = 0
  let latinLetters = 0
  for (const token of tokens) {
    const core = token.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
    if (!/\p{L}/u.test(core)) continue
    wordCount += 1
    letters += (core.match(/\p{L}/gu) ?? []).length
    latinLetters += (core.match(/\p{Script=Latin}/gu) ?? []).length
    const parts = core.split(/['’]/)
    const head = parts.length > 1 ? parts[0] : ''
    const last = parts.at(-1) ?? ''
    if ((head && ELISIONS.has(head)) || functionWords?.has(last)) functionHits += 1
  }
  const functionWordRate = wordCount ? functionHits / wordCount : 0
  const garbageCount = tokens.filter((token) => isGarbageToken(token, input.lang)).length
  const garbageRate = tokens.length ? garbageCount / tokens.length : 0
  const blockingGarbage = garbageCount >= MIN_GARBAGE_TOKENS_TO_BLOCK
  const scaled = (input.confidences ?? []).filter(Number.isFinite).map((c) => (c > 1 ? c / 100 : c))
  const meanConfidence = scaled.length ? scaled.reduce((a, b) => a + b, 0) / scaled.length : null

  const reasons: OcrQualityReason[] = []
  let level: OcrQualityLevel = 'good'
  const degrade = (to: OcrQualityLevel, reason: OcrQualityReason): void => {
    reasons.push(reason)
    if (to === 'unreadable' || level === 'good') level = to
  }

  // Blokujemy tylko przy dowodach zniekształcenia. Krótki napis albo rozkład bez słów funkcyjnych jest czytelny
  // (review r1: „Toilettes”, „Msza święta godz. 9:30”), więc sama długość czy mało słów funkcyjnych nie blokuje.
  if (
    NON_LATIN_LANGUAGES.has(input.lang) &&
    letters > 0 &&
    latinLetters / letters > WRONG_SCRIPT_LATIN_SHARE
  ) {
    degrade('unreadable', 'wrong-script')
  }
  const noFunctionWords = functionWords !== undefined && functionWordRate < UNREADABLE_FUNCTION_RATE
  if (noFunctionWords && garbageRate > POOR_GARBAGE_RATE && blockingGarbage) {
    degrade('unreadable', 'few-function-words')
  } else if (
    functionWords !== undefined &&
    functionWordRate < POOR_FUNCTION_RATE &&
    wordCount >= MIN_WORDS_FOR_FUNCTION_RATE
  ) {
    degrade('poor', 'few-function-words')
  }
  if (garbageRate > UNREADABLE_GARBAGE_RATE && blockingGarbage) degrade('unreadable', 'garbage-tokens')
  else if (garbageRate > POOR_GARBAGE_RATE) {
    degrade(noFunctionWords && blockingGarbage ? 'unreadable' : 'poor', 'garbage-tokens')
  }
  if (meanConfidence !== null && meanConfidence < POOR_CONFIDENCE) degrade('poor', 'low-confidence')

  return { level, reasons, wordCount, functionWordRate, garbageRate, meanConfidence }
}
