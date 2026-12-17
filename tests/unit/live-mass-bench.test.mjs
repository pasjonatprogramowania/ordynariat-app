/**
 * Testy funkcji pomocniczych benchmarku transmisji mszy (issue #583, część A).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildTranslationPrompt,
  chatterboxText,
  percentile,
  readWavPcm16,
  splitUtterances,
  wordErrorRate,
  writeWavPcm16,
} from '../eval/live-mass/lib.mjs'

test('WER: identyczny tekst = 0, wielkość liter i interpunkcja nie mają znaczenia', () => {
  assert.equal(wordErrorRate('Le Seigneur soit avec vous.', 'le seigneur, soit avec vous'), 0)
})

test('WER: jedna zamiana, jedno usunięcie i jedno wstawienie na 4 słowach = 0,75', () => {
  assert.equal(wordErrorRate('a b c d', 'a x c e f'), 0.75)
  assert.equal(wordErrorRate('a b c d', 'a c d'), 0.25)
})

test('WER: apostrof dzieli słowa (francuskie elizje)', () => {
  assert.equal(wordErrorRate("c'est l'Évangile", 'c est l évangile'), 0)
})

test('percentyl metodą najbliższej rangi', () => {
  assert.equal(percentile([5, 1, 3, 2, 4], 50), 3)
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95), 10)
  assert.equal(percentile([], 50), null)
})

test('WAV PCM16: zapis i odczyt zachowują próbki i częstotliwość', () => {
  const samples = Int16Array.from([0, 1000, -1000, 32767, -32768])
  const { sampleRate, samples: back } = readWavPcm16(writeWavPcm16(samples, 16000))
  assert.equal(sampleRate, 16000)
  assert.deepEqual([...back], [...samples])
})

test('VAD: dwie wypowiedzi rozdzielone ciszą 1 s', () => {
  const rate = 16000
  const tone = (sec) => Int16Array.from({ length: rate * sec }, (_, i) => Math.round(8000 * Math.sin(i / 5)))
  const silence = (sec) => new Int16Array(rate * sec)
  const audio = Int16Array.from([...tone(2), ...silence(1), ...tone(3), ...silence(1)])
  const parts = splitUtterances(audio, rate)
  assert.equal(parts.length, 2)
  assert.ok(Math.abs(parts[0].start / rate - 0) < 0.05)
  assert.ok(Math.abs(parts[1].start / rate - 3) < 0.05)
})

test('VAD: długa wypowiedź jest cięta na maxMs', () => {
  const rate = 16000
  const audio = Int16Array.from({ length: rate * 30 }, (_, i) => Math.round(8000 * Math.sin(i / 5)))
  const parts = splitUtterances(audio, rate, { maxMs: 10000 })
  assert.equal(parts.length, 3)
})

test('prompt MT zawiera tylko hasła glosariusza obecne w tekście', () => {
  const prompt = buildTranslationPrompt("Écoutons l'Évangile selon saint Jean.", 'fr')
  assert.match(prompt, /Évangile translates to Ewangelia/)
  assert.doesNotMatch(prompt, /Agneau de Dieu/)
  assert.match(prompt, /into Polish/)
})

test('tekst Chatterbox: znacznik języka, małe litery, NFKD', () => {
  assert.equal(chatterboxText('Pan Bóg'), '[pl]pan bóg')
})
