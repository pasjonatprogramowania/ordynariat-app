// Testy ekstraktora wykonywalnych przykładów curl z docs/architecture/api.md (N-05).
// Fixture'y w pamięci + asercje na prawdziwym dokumencie. Zero Dockera.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { extractExamples, toCurlRequest } from '../../../scripts/extract-api-examples.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..', '..', '..')
const REAL_FILE = join(ROOT, 'docs', 'architecture', 'api.md')

const COLLECTIONS = [
  'users',
  'pilgrimages',
  'groups',
  'participants',
  'songs',
  'prayers',
  'plan_days',
  'events',
  'map_points',
  'user_points',
  'favorites',
  'push_subscriptions',
  'access_logs',
  'email_messages',
]

const marker = (name: string): string => `# api-example: ${name}`

describe('extractExamples', () => {
  it('(a) blok bez znacznika nie trafia do wyniku', () => {
    const md = [
      '```bash',
      'curl -sS "http://127.0.0.1:8090/api/health"',
      '```',
      '',
      `${marker('health-check')}`,
      '```bash',
      'curl -sS "http://127.0.0.1:8090/api/health"',
      '```',
      '',
    ].join('\n')
    const out = extractExamples(md)
    expect(out).toHaveLength(1)
    expect(out[0].name).toBe('health-check')
  })

  it('(b) nieznana metoda → błąd', () => {
    expect(() =>
      toCurlRequest('zla-metoda', 'curl -X FROB "http://x/api/health"'),
    ).toThrow(/nieznana metoda/)
    const md = [`${marker('zla-metoda')}`, '```bash', 'curl -X FROB "http://x/api/health"', '```'].join(
      '\n',
    )
    expect(() => extractExamples(md)).toThrow(/nieznana metoda/)
  })

  it('(c) kolejność deterministyczna (sort po name)', () => {
    const md = [
      `${marker('zebra')}`,
      '```bash',
      'curl -sS "http://x/api/health"',
      '```',
      `${marker('alfabet')}`,
      '```bash',
      'curl -sS "http://x/api/health"',
      '```',
    ].join('\n')
    const first = extractExamples(md).map((e) => e.name)
    const second = extractExamples(md).map((e) => e.name)
    expect(first).toEqual(['alfabet', 'zebra'])
    expect(second).toEqual(first)
  })

  it('parsuje -X, -H, -d, URL i wieloliniowe curl z backslashami', () => {
    const out = toCurlRequest(
      'tworzenie',
      [
        'curl -sS -X POST "$BASE/api/collections/songs/records" \\',
        '  -H "Content-Type: application/json" \\',
        '  -H "Authorization: $TOKEN" \\',
        "  -d '{\"title\": \"X\"}'",
      ].join('\n'),
    )
    expect(out.method).toBe('POST')
    expect(out.path).toBe('/api/collections/songs/records')
    expect(out.headers['Content-Type']).toBe('application/json')
    expect(out.headers['Authorization']).toBe('$TOKEN')
    expect(out.body).toEqual({ title: 'X' })
    expect(out.expectedStatus).toBe(200)
  })

  it('(d) prawdziwy api.md: >=15 przykładów, każda z 14 kolekcji ma >=1', () => {
    const out = extractExamples(readFileSync(REAL_FILE, 'utf8'))
    expect(out.length).toBeGreaterThanOrEqual(15)
    for (const col of COLLECTIONS) {
      const dash = col.replace(/_/g, '-')
      const hit = out.filter(
        (e) => e.path.includes(`/api/collections/${col}`) || e.name.includes(col) || e.name.includes(dash),
      )
      expect(hit.length, `kolekcja ${col} bez przykładu`).toBeGreaterThanOrEqual(1)
    }
  })

  it('(e) każdy przykład ma expectedStatus i path od /api/', () => {
    const out = extractExamples(readFileSync(REAL_FILE, 'utf8'))
    for (const e of out) {
      expect(typeof e.expectedStatus, `${e.name}: expectedStatus`).toBe('number')
      expect(e.expectedStatus).toBeGreaterThanOrEqual(200)
      expect(e.expectedStatus).toBeLessThan(600)
      expect(e.path.startsWith('/api/'), `${e.name}: ${e.path}`).toBe(true)
    }
  })
})
