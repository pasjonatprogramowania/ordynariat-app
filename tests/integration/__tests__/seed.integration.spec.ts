/**
 * Testy strategii danych testowych i seeda (T-04) — projekt integracyjny Vitest.
 *
 * Bez działającego PocketBase suite z bazą jest POMIJANY z czytelnym
 * komunikatem (describe.skip), a nie zielony na sucho. Testy walidacji
 * fikstury nie wymagają serwera i działają zawsze.
 */
import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateFixture } from '../../../apps/api/seed/fixture-schema.mjs'
import { seedDatabase, serverUp, pbBase } from '../helpers/seed'

const here = dirname(fileURLToPath(import.meta.url))
const ROOT = join(here, '..', '..', '..')
const SEED_SCRIPT = join(ROOT, 'apps', 'api', 'seed', 'seed.mjs')
const FIXTURE_PATH = join(ROOT, 'tests', 'fixtures', 'seed.fixture.json')

const base = pbBase()

async function probe(): Promise<{ ready: boolean; reason: string }> {
  if (!(await serverUp(base))) return { ready: false, reason: `brak odpowiedzi ${base}` }
  try {
    await superToken()
    return { ready: true, reason: '' }
  } catch {
    return {
      ready: false,
      reason: `brak logowania superusera (${base}) — ustaw PB_ADMIN_EMAIL/PB_ADMIN_PASSWORD`,
    }
  }
}

const gate = await probe()
if (!gate.ready) {
  process.stderr.write(`[seed] Testy seeda z bazą POMINIĘTE (${gate.reason}).\n`)
}

const COUNTED = [
  'pilgrimages',
  'groups',
  'participants',
  'songs',
  'prayers',
  'plan_days',
  'events',
  'map_points',
] as const

async function superToken(): Promise<string> {
  // Serwer limituje auth per IP (`*:auth` 2/3 s) — przy 429 czekamy na koniec
  // okna zamiast padać (ten sam wzorzec co tests/integration/_auth.mjs).
  let r: Response | null = null
  for (let i = 0; i < 8; i++) {
    r = await fetch(`${base}/api/collections/_superusers/auth-with-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identity: process.env.PB_ADMIN_EMAIL ?? 'admin@example.com',
        password: process.env.PB_ADMIN_PASSWORD ?? 'admin-admin-12345',
      }),
    })
    if (r.status !== 429) break
    await new Promise((res) => setTimeout(res, 600))
  }
  if (!r || !r.ok) throw new Error(`auth superusera (${base}): ${r?.status}`)
  return (await r.json()).token as string
}

async function counts(token: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  for (const c of COUNTED) {
    const r = await fetch(`${base}/api/collections/${c}/records?perPage=1`, {
      headers: { Authorization: token },
    })
    if (r.status !== 200) throw new Error(`liczenie ${c}: ${r.status}`)
    out[c] = (await r.json()).totalItems as number
  }
  return out
}

const loadFixture = (): unknown => JSON.parse(readFileSync(FIXTURE_PATH, 'utf8'))

describe('seed — fikstura i walidacja (bez serwera)', () => {
  it('fikstura z brakującym polem jest odrzucana z nazwą pola', () => {
    const fixture = loadFixture() as { pilgrimages: Array<Record<string, unknown>> }
    delete fixture.pilgrimages[0]?.slug
    expect(() => validateFixture(fixture)).toThrow(/pilgrimages\[0\]\.slug/)
  })

  it('seedDatabase odrzuca fiksturę z brakującym polem (przed siecią)', async () => {
    const fixture = loadFixture() as { events: Array<Record<string, unknown>> }
    delete fixture.events[0]?.slug
    await expect(seedDatabase(fixture)).rejects.toThrow(/events\[0\]\.slug/)
  })

  it('każdy akord fikstury istnieje w słowniku chords', async () => {
    const { CHORD_DICTIONARY } = await import('@ordynariat/shared')
    const fixture = loadFixture() as {
      songs: Array<{ slug: string; lines: Array<{ chords: string }> }>
    }
    for (const song of fixture.songs) {
      for (const line of song.lines) {
        for (const symbol of line.chords.split(/\s+/).filter(Boolean)) {
          expect(symbol in CHORD_DICTIONARY, `${song.slug}: ${symbol}`).toBe(true)
        }
      }
    }
  })

  it('każdy akord fikstury renderuje się po normalizacji (tak jak w SongView)', async () => {
    const { CHORD_DICTIONARY } = await import('@ordynariat/shared')
    const { describeChord, normalizePolishChord } = await import('../../../packages/ui/src/chords.js')
    // SongView dodaje do słownika znormalizowane nazwy kluczy (`e` → `Em`, `h` → `Bm`).
    const names = new Set<string>()
    for (const chord of Object.keys(CHORD_DICTIONARY)) {
      names.add(chord)
      const name = describeChord(chord)?.name
      if (name) names.add(name)
    }
    const fixture = loadFixture() as {
      songs: Array<{ slug: string; lines: Array<{ chords: string }> }>
    }
    for (const song of fixture.songs) {
      for (const line of song.lines) {
        for (const symbol of line.chords.split(/\s+/).filter(Boolean)) {
          const normalized = normalizePolishChord(symbol)
          expect(normalized, `${song.slug}: ${symbol} nie normalizuje się`).not.toBeNull()
          expect(names.has(normalized ?? ''), `${song.slug}: ${symbol} → ${normalized}`).toBe(true)
        }
      }
    }
  })

  it('fikstura nie zawiera danych osobowych (tylko example.com, brak PESEL-i)', () => {
    const raw = readFileSync(FIXTURE_PATH, 'utf8')
    const emails = raw.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) ?? []
    expect([...new Set(emails.map((e) => e.split('@')[1]))]).toEqual(['example.com'])
    const withoutIds = raw.replace(/"[0-9a-f]{15}"/g, '')
    expect(/\b\d{11}\b/.test(withoutIds)).toBe(false)
  })
})

// ponytail: lokalne pominięcie bez działającego PocketBase — issue #394
describe.skipIf(!gate.ready)('seed — idempotencja i dry-run (wymaga PB)', () => {
  it('dwa seedy dają te same liczby rekordów', async () => {
    const index = await seedDatabase()
    expect(Object.keys(index.pilgrimages)).toHaveLength(2)
    expect(Object.keys(index.participants)).toHaveLength(8)
    expect(Object.keys(index.songs)).toHaveLength(5)
    expect(Object.keys(index.events)).toHaveLength(6)
    const before = await counts(await superToken())
    await seedDatabase()
    expect(await counts(await superToken())).toEqual(before)
  }, 60000)

  it('--dry-run nie zmienia bazy', async () => {
    const before = await counts(await superToken())
    const out = execFileSync('node', [SEED_SCRIPT, '--dry-run'], {
      encoding: 'utf8',
      env: { ...process.env, PB_URL: base },
    })
    expect(out).toMatch(/DRY-RUN/)
    expect(await counts(await superToken())).toEqual(before)
  }, 60000)
})
