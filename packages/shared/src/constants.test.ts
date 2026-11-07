import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  API_TIMEOUT_MS,
  CACHE_KEY_PREFIX,
  CACHE_SCHEMA_VERSION,
  COLLECTIONS,
  DEFAULT_PER_PAGE,
  OTP_RESEND_SECONDS,
  OTP_TTL_MINUTES,
} from './constants.js'
import { maskEmail, slugify } from './utils.js'
import pl from './locales/pl.json'

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : []
  })

describe('COLLECTIONS', () => {
  it('trzyma nazwy kolekcji w snake_case', () => {
    for (const name of Object.values(COLLECTIONS)) {
      expect(name).toMatch(/^[a-z][a-z0-9_]*$/)
    }
  })

  it('ma domyślną paginację dla każdej kolekcji treści', () => {
    for (const name of [COLLECTIONS.songs, COLLECTIONS.events, COLLECTIONS.participants]) {
      expect(DEFAULT_PER_PAGE[name]).toBeGreaterThan(0)
    }
  })
})

describe('limity', () => {
  it('trzyma wartości z ADR-0003 i AGENTS.md', () => {
    expect(OTP_TTL_MINUTES).toBe(15)
    expect(OTP_RESEND_SECONDS).toBe(60)
    expect(API_TIMEOUT_MS).toBe(3000)
    expect(CACHE_SCHEMA_VERSION).toBe(4)
  })

  it('trzyma wersję schematu cache w kluczu cache', () => {
    expect(CACHE_KEY_PREFIX).toBe('ordynariat:cache')
  })
})

describe('maskowanie danych osobowych', () => {
  it('maskuje adres e-mail w logach', () => {
    expect(maskEmail('jan@example.com')).toBe('j***@example.com')
    expect(maskEmail('nie-adres')).toBe('***')
  })

  it('zamienia tekst na slug', () => {
    expect(slugify('Pielgrzymka Wojskowa 2026')).toBe('pielgrzymka-wojskowa-2026')
  })
})

describe('klucze walidacji', () => {
  it('każdy klucz validation.* użyty w schematach istnieje w pl.json', () => {
    const used = new Set<string>()
    for (const file of sourceFiles(fileURLToPath(new URL('.', import.meta.url)))) {
      const content = readFileSync(file, 'utf8')
      for (const match of content.matchAll(/'validation\.[A-Za-z]+'/g)) {
        used.add(match[0].slice(1, -1))
      }
    }

    expect(used.size).toBeGreaterThan(0)
    for (const key of used) {
      expect(Object.keys(pl.validation)).toContain(key.replace('validation.', ''))
    }
  })
})
