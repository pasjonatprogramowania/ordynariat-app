// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import config from '../../../vite.config'
import { INITIAL_JS_LIMIT_BYTES, computeStartJs } from '../../../../../scripts/check-bundle-size.mjs'

const DIST = join(import.meta.dirname, '..', '..', '..', 'dist')
const MANIFEST = join(DIST, '.vite', 'manifest.json')
const hasDist = existsSync(MANIFEST)

const manifest = hasDist ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : {}
const entryKey = Object.keys(manifest).find((key) => manifest[key].isEntry)

const staticFiles = (key: string, seen = new Set<string>(), files: string[] = []): string[] => {
  if (seen.has(key)) return files
  seen.add(key)
  const chunk = manifest[key]
  if (!chunk) return files
  files.push(chunk.file)
  for (const imported of chunk.imports ?? []) staticFiles(imported, seen, files)
  return files
}

const output = config.build?.rollupOptions?.output
const manualChunks = (Array.isArray(output) ? undefined : output?.manualChunks) as
  ((id: string) => string | undefined) | undefined

describe('podział na chunki (P-09)', () => {
  it('mapuje moduły vendorów na stabilne nazwy', () => {
    expect(typeof manualChunks).toBe('function')
    const chunkFor = manualChunks as (id: string) => string | undefined

    expect(chunkFor('/repo/node_modules/quasar/dist/quasar.js')).toBe('vendor-vue')
    expect(chunkFor('/repo/node_modules/vue/dist/vue.js')).toBe('vendor-vue')
    expect(chunkFor('/repo/node_modules/leaflet/dist/leaflet.js')).toBe('vendor-leaflet')
    expect(chunkFor('/repo/node_modules/svguitar/dist/index.js')).toBe('vendor-svguitar')
    expect(chunkFor('/repo/apps/web/src/App.vue')).toBeUndefined()
  })

  it.skipIf(!hasDist)('wejście nie importuje Leaflet ani svguitar', () => {
    expect(entryKey).toBeDefined()
    const files = staticFiles(entryKey as string)

    expect(files.some((file) => file.includes('leaflet'))).toBe(false)
    expect(files.some((file) => file.includes('svguitar'))).toBe(false)
  })

  it.skipIf(!hasDist)('initial JS mieści się w budżecie 275 kB gzip (ADR-0094)', () => {
    const { totalBytes } = computeStartJs(DIST)

    expect(totalBytes).toBeLessThanOrEqual(INITIAL_JS_LIMIT_BYTES)
  })

  it.skipIf(!hasDist)('start nie ładuje zod (walidacja poza krytyczną ścieżką)', () => {
    const { files } = computeStartJs(DIST)

    expect(files.some((item) => item.file.includes('vendor-zod'))).toBe(false)
  })

  it.skipIf(!hasDist)('start nie zawiera kodu repozytoriów (issue #168)', () => {
    const files = computeStartJs(DIST).files.map((item) => item.file)

    expect(files.some((file) => file.includes('bootstrap'))).toBe(true)
    // Marker z `packages/api-client/src/repositories.ts` - repozytoria muszą
    // być w leniwym chunku, nie w grafie startowym.
    for (const file of files) {
      const content = readFileSync(join(DIST, file), 'utf8')
      expect(content).not.toContain('Rekord został zmieniony przez inną osobę')
    }
  })
})
