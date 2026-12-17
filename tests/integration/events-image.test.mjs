// #574 / ADR-0100: zdjęcie wydarzenia planu - upload, ochrona pliku,
// zachowanie przy zwykłej aktualizacji, podmiana i jawne wyczyszczenie pola.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { adminToken, createRecord, makePilgrimage, slug, uid } from './_helpers.mjs'

const server = await ensureTestServer({ port: 8091 })
after(() => server.cleanup())
const BASE = server.base

// 1x1 PNG - poprawny obraz bez binarki w repo.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

const pngBlob = () => new Blob([PNG], { type: 'image/png' })

const patchWithImage = async (id, token, image, filename = 'plan.png') => {
  const form = new FormData()
  if (image instanceof Blob) form.set('image', image, filename)
  else form.set('image', image)
  const r = await fetch(`${BASE}/api/collections/events/records/${id}`, {
    method: 'PATCH',
    headers: { Authorization: token },
    body: form,
  })
  return { status: r.status, body: await r.json() }
}

const fileUrl = (id, name) => `${BASE}/api/files/events/${id}/${encodeURIComponent(name)}`

test('events.image: upload, ochrona pliku, zachowanie, podmiana i wyczyszczenie', async () => {
  const token = await adminToken()
  const pilgrimage = (await makePilgrimage(token)).body
  assert.ok(pilgrimage?.id, JSON.stringify(pilgrimage))
  const day = await createRecord(
    'plan_days',
    {
      pilgrimage: pilgrimage.id,
      date: '2026-08-15 06:00:00.000Z',
      day_number: 1,
      is_published: true,
    },
    token,
  )
  assert.equal(day.status, 200, JSON.stringify(day.body))
  const event = await createRecord(
    'events',
    {
      pilgrimage: pilgrimage.id,
      day: day.body.id,
      slug: slug('img'),
      title: 'Zbiórka z mapką',
      type: 'departure',
      starts_at: '2026-08-15 07:00:00.000Z',
    },
    token,
  )
  assert.equal(event.status, 200, JSON.stringify(event.body))
  const id = event.body.id
  assert.ok(!event.body.image, 'nowe wydarzenie bez zdjęcia')

  // 1. Upload zdjęcia (multipart) i ochrona pliku.
  const uploaded = await patchWithImage(id, token, pngBlob())
  assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body))
  const first = uploaded.body.image
  assert.match(String(first), /\.png$/, `nazwa pliku: ${first}`)

  const anonymous = await fetch(fileUrl(id, first))
  assert.equal(anonymous.status, 404, `anonimowy dostęp: ${anonymous.status}`)

  const tokenRes = await fetch(`${BASE}/api/files/token`, {
    method: 'POST',
    headers: { Authorization: token },
  })
  assert.equal(tokenRes.status, 200)
  const fileToken = (await tokenRes.json()).token
  const authorized = await fetch(`${fileUrl(id, first)}?token=${encodeURIComponent(fileToken)}`)
  assert.equal(authorized.status, 200, 'zalogowany z tokenem widzi plik')
  assert.match(authorized.headers.get('content-type') ?? '', /^image\/png/)

  // 2. Zwykła aktualizacja JSON nie kasuje zdjęcia.
  const renamed = await fetch(`${BASE}/api/collections/events/records/${id}`, {
    method: 'PATCH',
    headers: { Authorization: token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Zbiórka - nowy tytuł' }),
  })
  assert.equal(renamed.status, 200)
  assert.equal((await renamed.json()).image, first, 'bez uploadu zdjęcie zostaje')

  // 3. Podmiana: nowy plik zastępuje stary.
  const replaced = await patchWithImage(id, token, pngBlob(), 'mapka.png')
  assert.equal(replaced.status, 200, JSON.stringify(replaced.body))
  assert.match(String(replaced.body.image), /\.png$/)
  assert.notEqual(replaced.body.image, first, 'podmiana zmienia nazwę pliku')

  // 4. Jawne wyczyszczenie pustym polem.
  const cleared = await patchWithImage(id, token, '')
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body))
  assert.ok(!cleared.body.image, `po wyczyszczeniu: ${JSON.stringify(cleared.body.image)}`)

  // 5. Plik po wyczyszczeniu nie jest już serwowany.
  const gone = await fetch(`${fileUrl(id, replaced.body.image)}?token=${encodeURIComponent(fileToken)}`)
  assert.equal(gone.status, 404, `stary plik: ${gone.status}`)
})
