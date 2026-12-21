// #656: licznik anonimowych zapisów musi być wspólny dla wszystkich runtime'ów
// JSVM. PocketBase uruchamia hooki w puli osobnych kontekstów goja, więc licznik
// w globalThis nie działa między żądaniami. Test wysyła 8 równoległych zapisów
// z jednego IP (różne e-maile, żeby nie zadziałała kontrola duplikatów e-mail):
// limit IP (5/h) ma przepuścić dokładnie 5.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, makePilgrimageApi, uid } from './_auth.mjs'

// PB_RATE_LIMITS_DISABLED=1 wyłącza wbudowany limiter IP PocketBase,
// żeby 429 pochodziło wyłącznie z limitu anonimowych zapisów (#187).
const { base, cleanup } = await ensureTestServer({
  port: 8141,
  env: { PB_RATE_LIMITS_DISABLED: '1' },
})
after(() => cleanup())

async function postAnonymousParticipant(pilgrimageId, email) {
  const r = await fetch(`${base}/api/collections/participants/records`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pilgrimage: pilgrimageId,
      user: '',
      first_name: 'Anonim',
      last_name: 'Limitowy',
      email,
      phone: '600100200',
      military_unit: '1 Batalion Łączności',
      rank: 'porucznik',
      position: 'dowódca plutonu',
      consent_processing: true,
      consent_image: true,
      consent_version: '2026-12-14-v2',
    }),
  })
  return r.status
}

test('8 równoległych anonimowych zapisów z jednego IP: 5 × 200, 3 × 429', async () => {
  const su = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, su)
  const run = uid()

  const statuses = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      postAnonymousParticipant(pilgrimage.id, `anon-limit-${run}-${i}@example.com`),
    ),
  )

  const accepted = statuses.filter((s) => s === 200).length
  const limited = statuses.filter((s) => s === 429).length
  assert.equal(accepted, 5, `statusy: ${statuses.join(',')}`)
  assert.equal(limited, 3, `statusy: ${statuses.join(',')}`)
})
