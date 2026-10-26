// Porównanie kluczy fikstur MSW z odpowiedzią prawdziwego API (T-09).
// Użycie: node scripts/check-mocks-vs-api.mjs [--json] [--base-url URL]
// Wyjście: "0 mismatches" albo lista różnic; exit 1 przy mismatchu,
// czytelny komunikat (exit 1) gdy API nie działa. Nic nie zapisuje.
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const BASE =
  process.env.PB_TEST_URL ||
  process.argv.find((a) => a.startsWith('--base-url='))?.slice(11) ||
  'http://127.0.0.1:8090'
const AS_JSON = process.argv.includes('--json')

// Pola metadanych PocketBase - są w odpowiedzi, ale nie w fiksturach ani we wzorcu.
const META_KEYS = new Set(['collectionId', 'collectionName', 'created', 'updated', 'expand'])

async function main() {
  const fixture = JSON.parse(await readFile(join(ROOT, 'tests/mocks/fixtures/pilgrimage-api.json'), 'utf8'))

  let health
  try {
    health = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(5000) })
  } catch {
    console.error(`API nie działa: brak odpowiedzi z ${BASE}/api/health.`)
    console.error('Uruchom backend (np. docker compose up) albo ustaw PB_TEST_URL i spróbuj ponownie.')
    process.exitCode = 1
    return
  }
  if (health.status !== 200) {
    console.error(`API nie działa: ${BASE}/api/health zwróciło status ${health.status}.`)
    process.exitCode = 1
    return
  }

  const auth = await fetch(`${BASE}/api/collections/_superusers/auth-with-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identity: process.env.PB_ADMIN_EMAIL || 'admin@example.com',
      password: process.env.PB_ADMIN_PASSWORD || 'admin-admin-12345',
    }),
  })
  if (!auth.ok) {
    console.error(`API nie działa: logowanie superusera zwróciło status ${auth.status}.`)
    console.error('Sprawdź PB_ADMIN_EMAIL / PB_ADMIN_PASSWORD.')
    process.exitCode = 1
    return
  }
  const token = (await auth.json()).token

  const mismatches = []
  for (const [collection, list] of Object.entries(fixture)) {
    const mockKeys = new Set(Object.keys(list.items[0] || {}))
    let apiRecord
    try {
      const r = await fetch(`${BASE}/api/collections/${collection}/records?page=1&perPage=1`, {
        headers: { Authorization: token },
      })
      if (!r.ok) {
        mismatches.push({ collection, key: '(lista)', where: 'api', note: `status ${r.status}` })
        continue
      }
      apiRecord = (await r.json()).items[0]
    } catch (error) {
      mismatches.push({ collection, key: '(lista)', where: 'api', note: String(error) })
      continue
    }
    if (!apiRecord) continue // pusta kolekcja - brak punktu odniesienia
    const apiKeys = new Set(Object.keys(apiRecord).filter((k) => !META_KEYS.has(k)))
    for (const key of mockKeys) {
      if (key === 'collectionId' || key === 'collectionName' || key === 'created' || key === 'updated')
        continue
      if (!apiKeys.has(key)) mismatches.push({ collection, key, where: 'mock' })
    }
    for (const key of apiKeys) {
      if (!mockKeys.has(key)) mismatches.push({ collection, key, where: 'api' })
    }
  }

  if (AS_JSON) {
    console.log(JSON.stringify({ base: BASE, mismatches }, null, 2))
  } else if (mismatches.length === 0) {
    console.log(`OK: 0 mismatches (${Object.keys(fixture).length} kolekcji, ${BASE})`)
  } else {
    console.error(`${mismatches.length} mismatches (mock <-> ${BASE}):`)
    for (const m of mismatches) {
      console.error(
        `- ${m.collection}.${m.key}: tylko po stronie ${m.where === 'mock' ? 'mocka' : 'API'}${m.note ? ` (${m.note})` : ''}`,
      )
    }
  }
  // UWAGA: ustawiamy exitCode zamiast process.exit() - wyjście z otwartymi
  // połączeniami keep-alive crashuje Node na Windows (libuv assertion).
  process.exitCode = mismatches.length === 0 ? 0 : 1
}

await main()
