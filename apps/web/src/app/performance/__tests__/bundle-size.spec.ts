import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { computeInitialJs, computeStartJs } from '../../../../../../scripts/check-bundle-size.mjs'

const SCRIPT = join(import.meta.dirname, '../../../../../../scripts/check-bundle-size.mjs')
const dirs: string[] = []

const makeDist = (entryBytes: Uint8Array, vendorBytes: Uint8Array): string => {
  const dir = mkdtempSync(join(tmpdir(), 'ordynariat-bundle-'))
  dirs.push(dir)
  mkdirSync(join(dir, '.vite'), { recursive: true })
  mkdirSync(join(dir, 'assets'), { recursive: true })
  writeFileSync(join(dir, 'assets/index.js'), entryBytes)
  writeFileSync(join(dir, 'assets/vendor.js'), vendorBytes)
  writeFileSync(join(dir, 'assets/bootstrap.js'), new Uint8Array(1024))
  writeFileSync(join(dir, 'assets/lazy-view.js'), new Uint8Array(2048))
  writeFileSync(
    join(dir, '.vite/manifest.json'),
    JSON.stringify({
      'index.html': {
        file: 'assets/index.js',
        isEntry: true,
        imports: ['_vendor'],
        dynamicImports: ['src/bootstrap.ts'],
      },
      _vendor: { file: 'assets/vendor.js' },
      'src/bootstrap.ts': {
        file: 'assets/bootstrap.js',
        imports: [],
        dynamicImports: ['src/views/PlanView.vue'],
      },
      'src/views/PlanView.vue': { file: 'assets/lazy-view.js' },
    }),
  )
  return dir
}

const incompressible = (size: number): Uint8Array => new Uint8Array(randomBytes(size))

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('check-bundle-size', () => {
  it('sumuje wejście i importy statyczne', () => {
    const dist = makeDist(new Uint8Array(1000), new Uint8Array(2000))

    const result = computeInitialJs(dist)

    expect(result.files.map((file) => file.file)).toEqual(['assets/index.js', 'assets/vendor.js'])
    expect(result.totalBytes).toBeGreaterThan(0)
  })

  it('start JS dolicza bootstrap, ale nie leniwe widoki', () => {
    const dist = makeDist(new Uint8Array(1000), new Uint8Array(2000))

    const result = computeStartJs(dist)

    expect(result.files.map((file) => file.file)).toEqual([
      'assets/index.js',
      'assets/vendor.js',
      'assets/bootstrap.js',
    ])
  })

  it('kończy się kodem 1 przy przekroczeniu 250 kB', () => {
    const dist = makeDist(incompressible(200 * 1024), incompressible(80 * 1024))

    const result = spawnSync(process.execPath, [SCRIPT, dist], { encoding: 'utf8' })

    expect(result.stderr).toContain('PRZEKROCZONO')
    expect(result.status).toBe(1)
  })

  it('kończy się kodem 0, gdy budżet jest dotrzymany', () => {
    const dist = makeDist(incompressible(100 * 1024), incompressible(50 * 1024))

    const result = spawnSync(process.execPath, [SCRIPT, dist], { encoding: 'utf8' })

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('RAZEM')
  })

  it('bez manifestu kończy się błędem z czytelnym komunikatem', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ordynariat-bundle-'))
    dirs.push(dir)

    expect(() => computeInitialJs(dir)).toThrow(/Brak manifestu Vite/)
  })
})
