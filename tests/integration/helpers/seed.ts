/**
 * Seed bazy do testów integracyjnych (T-04): wstawia fiksturę
 * `tests/fixtures/seed.fixture.json` przez HTTP z sesją administratora.
 *
 * Idempotentny (upsert po kluczu naturalnym) — drugie wywołanie nie duplikuje.
 * Rzuca czytelny błąd, gdy serwer nie odpowiada (zamiast wisieć na fetchu).
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateFixture } from '../../../apps/api/seed/fixture-schema.mjs'

export interface SeedIndex {
  /** slug pielgrzymki → id w bazie */
  pilgrimages: Record<string, string>
  /** email uczestnika → id w bazie */
  participants: Record<string, string>
  /** slug pieśni → id w bazie */
  songs: Record<string, string>
  /** slug wydarzenia → id w bazie */
  events: Record<string, string>
}

type Fixture = ReturnType<typeof validateFixture>

const here = dirname(fileURLToPath(import.meta.url))
const FIXTURE_PATH = join(here, '..', '..', 'fixtures', 'seed.fixture.json')

export const pbBase = (): string => process.env.PB_TEST_URL ?? 'http://127.0.0.1:8090'

export async function serverUp(base: string = pbBase()): Promise<boolean> {
  try {
    const r = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5000) })
    return r.status === 200
  } catch {
    return false
  }
}

const esc = (value: string): string => value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")

async function api(base: string, path: string, method: string, token?: string, body?: unknown) {
  let r: Response
  try {
    r = await fetch(`${base}${path}`, {
      method,
      headers: { ...(token ? { Authorization: token } : {}), 'Content-Type': 'application/json' },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
  } catch {
    throw new Error(
      `seedDatabase: brak połączenia z PocketBase (${base}) — uruchom serwer albo ustaw PB_TEST_URL.`,
    )
  }
  if (r.status !== 200) {
    throw new Error(`${method} ${path} → ${r.status}: ${(await r.text()).slice(0, 200)}`)
  }
  return r.json() as Promise<{ items?: Array<{ id: string }>; token?: string; id?: string }>
}

async function superToken(base: string): Promise<string> {
  // Serwer limituje auth per IP (`*:auth` 2/3 s) — przy 429 czekamy na koniec
  // okna zamiast przerywać (ten sam wzorzec co tests/integration/_auth.mjs).
  let body: { token?: string } | null = null
  for (let i = 0; i < 8; i++) {
    try {
      body = await api(base, '/api/collections/_superusers/auth-with-password', 'POST', undefined, {
        identity: process.env.PB_ADMIN_EMAIL ?? 'admin@example.com',
        password: process.env.PB_ADMIN_PASSWORD ?? 'admin-admin-12345',
      })
      break
    } catch (err) {
      if (!String((err as Error).message).includes('→ 429') || i === 7) throw err
      await new Promise((res) => setTimeout(res, 600))
    }
  }
  if (!body.token) throw new Error('seedDatabase: logowanie superusera nie zwróciło tokenu.')
  return body.token
}

async function findId(
  base: string,
  token: string,
  collection: string,
  filter: string,
): Promise<string | null> {
  const body = await api(
    base,
    `/api/collections/${collection}/records?filter=${encodeURIComponent(filter)}&perPage=1`,
    'GET',
    token,
  )
  return body.items && body.items.length > 0 ? (body.items[0]?.id ?? null) : null
}

async function upsert(
  base: string,
  token: string,
  collection: string,
  filter: string,
  data: Record<string, unknown>,
): Promise<string> {
  const existing = await findId(base, token, collection, filter)
  if (existing) {
    await api(base, `/api/collections/${collection}/records/${existing}`, 'PATCH', token, data)
    return existing
  }
  const created = await api(base, `/api/collections/${collection}/records`, 'POST', token, data)
  if (!created.id) throw new Error(`seedDatabase: POST ${collection} nie zwrócił id.`)
  return created.id as string
}

function loadDefaultFixture(): Fixture {
  return validateFixture(JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')))
}

/**
 * Wstawia fiksturę (domyślnie `seed.fixture.json`) i zwraca mapy kluczy na id.
 * Fikstura jest walidowana PRZED pierwszym żądaniem — błąd pola nie rusza bazy.
 */
export async function seedDatabase(fixture: unknown = loadDefaultFixture()): Promise<SeedIndex> {
  const data = validateFixture(fixture)
  const base = pbBase()
  if (!(await serverUp(base))) {
    throw new Error(
      `seedDatabase: brak połączenia z PocketBase (${base}) — uruchom serwer albo ustaw PB_TEST_URL.`,
    )
  }
  const token = await superToken(base)

  const index: SeedIndex = { pilgrimages: {}, participants: {}, songs: {}, events: {} }

  for (const p of data.pilgrimages) {
    const { slug, ...rest } = p
    index.pilgrimages[slug] = await upsert(base, token, 'pilgrimages', `slug = '${esc(slug)}'`, {
      slug,
      ...rest,
    })
  }
  const pgId = (slug: string): string => {
    const id = index.pilgrimages[slug]
    if (!id) throw new Error(`seedDatabase: nieznana pielgrzymka w fiksturze: ${slug}`)
    return id
  }

  const omit = (obj: Record<string, unknown>, ...keys: string[]): Record<string, unknown> =>
    Object.fromEntries(Object.entries(obj).filter(([key]) => !keys.includes(key)))

  const groupIds: Record<string, string> = {}
  for (const g of data.groups) {
    const pilgrimage = pgId(g.pilgrimage)
    const rest = omit(g, 'pilgrimage')
    groupIds[`${pilgrimage}|${g.name}`] = await upsert(
      base,
      token,
      'groups',
      `pilgrimage = '${pilgrimage}' && name = '${esc(g.name)}'`,
      { pilgrimage, ...rest },
    )
  }

  for (const entry of data.participants) {
    const pilgrimage = pgId(entry.pilgrimage)
    const rest = omit(entry, 'pilgrimage', 'group')
    const payload: Record<string, unknown> = { pilgrimage, ...rest }
    if (entry.group) {
      const groupId = groupIds[`${pilgrimage}|${entry.group}`]
      if (!groupId) throw new Error(`seedDatabase: nieznana grupa w fiksturze: ${entry.group}`)
      payload.group = groupId
    }
    index.participants[entry.email] = await upsert(
      base,
      token,
      'participants',
      `pilgrimage = '${pilgrimage}' && email = '${esc(entry.email)}'`,
      payload,
    )
  }

  for (const entry of data.songs) {
    const pilgrimage = pgId(entry.pilgrimage)
    const rest = omit(entry, 'pilgrimage')
    index.songs[entry.slug] = await upsert(
      base,
      token,
      'songs',
      `pilgrimage = '${pilgrimage}' && slug = '${esc(entry.slug)}'`,
      { pilgrimage, ...rest },
    )
  }

  for (const entry of data.prayers) {
    const pilgrimage = pgId(entry.pilgrimage)
    const rest = omit(entry, 'pilgrimage')
    await upsert(base, token, 'prayers', `pilgrimage = '${pilgrimage}' && slug = '${esc(entry.slug)}'`, {
      pilgrimage,
      ...rest,
    })
  }

  const dayIds: Record<string, string> = {}
  for (const entry of data.plan_days) {
    const pilgrimage = pgId(entry.pilgrimage)
    const rest = omit(entry, 'pilgrimage')
    dayIds[`${pilgrimage}|${entry.day_number}`] = await upsert(
      base,
      token,
      'plan_days',
      `pilgrimage = '${pilgrimage}' && day_number = ${entry.day_number}`,
      { pilgrimage, ...rest },
    )
  }

  for (const entry of data.events) {
    const pilgrimage = pgId(entry.pilgrimage)
    const day = dayIds[`${pilgrimage}|${entry.day_number}`]
    if (!day) throw new Error(`seedDatabase: nieznany dzień w fiksturze: ${entry.day_number}`)
    const rest = omit(entry, 'pilgrimage', 'day_number')
    index.events[entry.slug] = await upsert(
      base,
      token,
      'events',
      `pilgrimage = '${pilgrimage}' && slug = '${esc(entry.slug)}'`,
      { pilgrimage, day, ...rest },
    )
  }

  for (const entry of data.map_points) {
    const pilgrimage = pgId(entry.pilgrimage)
    const rest = omit(entry, 'pilgrimage')
    await upsert(base, token, 'map_points', `pilgrimage = '${pilgrimage}' && name = '${esc(entry.name)}'`, {
      pilgrimage,
      ...rest,
    })
  }

  return index
}
