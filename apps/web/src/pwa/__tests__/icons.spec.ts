import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { pilgrimIcons } from '../../icon-set'

const SRC_DIR = join(fileURLToPath(import.meta.url), '..', '..', '..')
const UI_SRC_DIR = join(SRC_DIR, '..', '..', '..', 'packages', 'ui', 'src')
const INDEX_HTML = join(SRC_DIR, '..', 'index.html')

/** Katalogi pomijane: testy oraz `preview` (komponenty podglądu tylko dla admina). */
const SKIP_DIRS = new Set(['__tests__', 'preview'])

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return SKIP_DIRS.has(name) ? [] : walk(path)
    if (/\.(test|spec)\.ts$/.test(name)) return []
    return /\.(ts|vue)$/.test(name) ? [path] : []
  })

/** Nazwy `mdi-*` użyte w szablonach i kodzie (bez samej ścieżki importu). */
const usedIcons = (): string[] => {
  const found = new Set<string>()
  for (const file of [...walk(SRC_DIR), ...walk(UI_SRC_DIR)]) {
    const content = readFileSync(file, 'utf8')
    for (const match of content.matchAll(/\bmdi-[a-z0-9-]+\b/g)) {
      if (match[0] !== 'mdi-v7') found.add(match[0])
    }
  }
  return [...found]
}

describe('ikony MDI jako SVG', () => {
  it('każda użyta nazwa mdi-* ma wpis w mapie glifów', () => {
    const missing = usedIcons().filter((name) => pilgrimIcons[name] === undefined)
    expect(missing).toEqual([])
  })

  it('nie ładuje fontu ani CSS Material Design Icons', () => {
    const bundle =
      walk(SRC_DIR)
        .map((file) => readFileSync(file, 'utf8'))
        .join('\n') + readFileSync(INDEX_HTML, 'utf8')
    expect(bundle).not.toContain('quasar/extras/mdi-v7/mdi-v7.css')
    expect(bundle).not.toContain('fonts.googleapis.com')
    expect(bundle).not.toContain('fonts.gstatic.com')
  })
})
