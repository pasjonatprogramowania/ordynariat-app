// Klient i pętla workera (ADR-0065): rozpoznawanie błędów poświadczeń.
// Token konta technicznego wygasa, więc pętla musi ponowić logowanie.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isAuthError } from '../src/worker.mjs'

test('isAuthError: 401/403 to wygasłe poświadczenie, inne błędy nie', () => {
  assert.equal(isAuthError(new Error('GET /api/collections/recordings/records → 401')), true)
  assert.equal(isAuthError(new Error('PATCH /api/collections/recordings/records/r1 → 403')), true)
  assert.equal(isAuthError(new Error('GET /api/collections/recordings/records → 500')), false)
  assert.equal(isAuthError(new Error('pobranie oryginału → 404')), false)
  assert.equal(isAuthError(undefined), false)
})
