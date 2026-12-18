/**
 * Testy metryk jakości i poprawności tłumaczenia (issue #596, części B i C).
 * Wartości oczekiwane policzone ręcznie.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { charErrorRate, termErrorRate } from '../eval/live-mass/wer.mjs'
import {
  GLOSSARY,
  glossaryAccuracy,
  percentileStats,
  realTimeFactor,
  percentile,
} from '../eval/live-mass/lib.mjs'
import {
  hasPreamble,
  isPolish,
  numbersPreserved,
  polishScore,
  sentenceCount,
  sentenceRatio,
} from '../eval/live-mass/quality.mjs'

test('CER: normalizacja wielkości liter, interpunkcji i białych znaków', () => {
  assert.equal(charErrorRate('Le Seigneur, soit avec vous.', 'le seigneur soit avec vous'), 0)
  assert.ok(Math.abs(charErrorRate('abc', 'adc') - 1 / 3) < 1e-12)
  assert.ok(Math.abs(charErrorRate('abcd', 'ab') - 0.5) < 1e-12)
  assert.equal(charErrorRate('', ''), 0)
  assert.equal(charErrorRate('', 'a'), 1)
})

test('WER terminów glosariusza: identyczna hipoteza = 0 (bez przecieków słów słownika)', () => {
  const frTerms = Object.keys(GLOSSARY.fr)
  const ref =
    'Agneau de Dieu, qui enlèves le péché du monde. La parole de la loi de Moïse dans la maison de la vie.'
  assert.equal(termErrorRate(ref, ref, frTerms), 0)
})

test('WER terminów: identyczny tekst z terminami w różnych miejscach = 0', () => {
  const frTerms = Object.keys(GLOSSARY.fr)
  assert.equal(
    termErrorRate('La maison de Dieu. Agneau de Dieu.', 'La maison de Dieu. Agneau de Dieu.', frTerms),
    0,
  )
  assert.equal(
    termErrorRate(
      'Le pèlerin prie. Seigneur, prends pitié. Le Seigneur soit avec vous.',
      'Le pèlerin prie. Seigneur, prends pitié. Le Seigneur soit avec vous.',
      frTerms,
    ),
    0,
  )
})

test('WER terminów: termin nie wystąpił w hipotezie = 1', () => {
  const frTerms = Object.keys(GLOSSARY.fr)
  assert.equal(termErrorRate('Agneau de Dieu.', 'La maison de Dieu, agneau.', frTerms), 1)
})

test('WER terminów glosariusza: brak jednego słowa w terminie', () => {
  const terms = ['le Seigneur soit avec vous', 'Évangile']
  const ref = "Le Seigneur soit avec vous, écoutons l'Évangile."
  const hyp = "Le Seigneur avec vous, écoutons l'Évangile."
  // Niekompletna sekwencja terminu nie jest liczona jako wystąpienie: tylko „Évangile” dopasowane → 5/6.
  assert.ok(Math.abs(termErrorRate(ref, hyp, terms) - 5 / 6) < 1e-12)
  assert.equal(termErrorRate('rien ici', 'rien', terms), null)
})

test('trafność glosariusza w tłumaczeniu', () => {
  const source = "Écoutons l'Évangile selon saint Jean. Agneau de Dieu, prends pitié."
  const full = 'Ewangelia wg św. Jana. Baranku Boży, zmiłuj się.'
  assert.equal(glossaryAccuracy(source, full, 'fr'), 1)
  assert.equal(glossaryAccuracy(source, 'Ewangelia.', 'fr'), 0.5)
  assert.equal(glossaryAccuracy('Rien de liturgique.', 'Nic.', 'fr'), null)
})

test('glosariusz: odmiana polska i granice słów w źródle', () => {
  assert.equal(glossaryAccuracy("Lecture de l'Évangile", 'Czytanie Ewangelii', 'fr'), 1)
  assert.equal(glossaryAccuracy('La communion', 'Komunii Świętej', 'fr'), 1)
  assert.equal(glossaryAccuracy('Le Saint-Esprit', 'Ducha Świętego', 'fr'), 1)
  assert.equal(glossaryAccuracy('Le prêtre parle', 'Słowa kapłana', 'fr'), 1)
  // "pèlerinage" nie może trafiać w termin "pèlerin" (granica słowa w źródle)
  assert.equal(glossaryAccuracy('pèlerinage et Évangile', 'pielgrzymka i coś', 'fr'), 0.5)
})

test('glosariusz: odrzuca luźne dopasowania rdzenia', () => {
  assert.equal(glossaryAccuracy('communion', 'komunikat o świętach', 'fr'), 0)
  assert.equal(glossaryAccuracy('Saint-Esprit', 'duchowny świętuje', 'fr'), 0)
})

test('percentyle p50/p95/max i RTF', () => {
  assert.deepEqual(percentileStats([5, 1, 3, 4, 2, 6, 7, 8, 9, 10]), { p50: 5, p95: 10, max: 10 })
  assert.deepEqual(percentileStats([]), { p50: null, p95: null, max: null })
  assert.equal(realTimeFactor(2500, 10), 0.25)
  assert.equal(realTimeFactor(1000, 0), null)
  assert.equal(percentile([1, 2], 50), 1)
})

test('brak preambuły modelu', () => {
  assert.equal(hasPreamble('Oto tłumaczenie: Pan z wami.'), true)
  assert.equal(hasPreamble('Here is the translation: Pan z wami.'), true)
  assert.equal(hasPreamble('Pan z wami.'), false)
})

test('zachowane liczby w tłumaczeniu', () => {
  assert.equal(
    numbersPreserved('Le 25 décembre 2026, 12 000 personnes.', '25 grudnia 2026, 12 000 osób.'),
    true,
  )
  assert.equal(numbersPreserved('Le 25 décembre 2026.', '25 grudnia.'), false)
  assert.equal(numbersPreserved('Il a 1.5 ans.', 'Ma 1,5 roku.'), true)
  assert.equal(numbersPreserved('1 000 personnes', '1000 osób'), true)
})

test('heurystyka języka polskiego', () => {
  assert.equal(isPolish('Pan z wami.'), true)
  assert.equal(isPolish('Idźcie w pokoju Chrystusa.'), true)
  assert.equal(isPolish('Here is the translation.'), false)
  assert.equal(isPolish('Le Seigneur soit avec vous.'), false)
  assert.ok(polishScore('Bracia i siostry, Pan z wami.') > 0.3)
})

test('liczba zdań i stosunek po tłumaczeniu', () => {
  assert.equal(sentenceCount('Un. Deux! Trois ?'), 3)
  assert.equal(sentenceRatio('Un. Deux. Trois.', 'Jeden. Dwa. Trzy.'), 1)
  assert.ok(Math.abs(sentenceRatio('Un. Deux. Trois.', 'Jeden. Dwa.') - 2 / 3) < 1e-12)
  assert.equal(sentenceRatio('Il a 1.5 ans.', 'Ma 1,5 roku.'), 1)
})
