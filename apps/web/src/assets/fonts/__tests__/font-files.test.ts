import { createRequire } from 'node:module'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const poppinsRoot = dirname(require.resolve('@fontsource/poppins'))
const extrasRoot = dirname(require.resolve('@quasar/extras/package.json'))

const POPPINS_WEIGHTS = ['400', '500', '600', '700'] as const
const SUBSETS = ['latin', 'latin-ext'] as const

const fileSize = (path: string): number => (existsSync(path) ? statSync(path).size : 0)

describe('fonty i ikony self-host', () => {
  it('każdy plik Poppins istnieje i ma sensowny rozmiar', () => {
    for (const weight of POPPINS_WEIGHTS) {
      for (const subset of SUBSETS) {
        const path = join(poppinsRoot, 'files', `poppins-${subset}-${weight}-normal.woff2`)
        const size = fileSize(path)
        expect(size, path).toBeGreaterThan(1024)
        expect(size, path).toBeLessThan(400_000)
      }
    }
  })

  it('czcionka ikon Material Design istnieje i nie jest pustym plikiem', () => {
    const path = join(extrasRoot, 'exports', 'mdi-v7', 'materialdesignicons-webfont.woff2')
    const size = fileSize(path)

    expect(size).toBeGreaterThan(1024)
    expect(size).toBeLessThan(500_000)
  })

  it('zestaw Poppins mieści się w budżecie 400 kB', () => {
    const total = POPPINS_WEIGHTS.reduce(
      (sum, weight) =>
        sum +
        SUBSETS.reduce(
          (subsetSum, subset) =>
            subsetSum + fileSize(join(poppinsRoot, 'files', `poppins-${subset}-${weight}-normal.woff2`)),
          0,
        ),
      0,
    )

    expect(total).toBeLessThan(400_000)
  })

  it('plik z licencjami zawiera atrybucję Poppins i ikon', () => {
    const fromPackage = join(process.cwd(), 'src', 'assets', 'fonts', 'LICENSE.txt')
    const fromRoot = join(process.cwd(), 'apps', 'web', 'src', 'assets', 'fonts', 'LICENSE.txt')
    const license = readFileSync(existsSync(fromPackage) ? fromPackage : fromRoot, 'utf8')

    expect(license).toContain('Poppins')
    expect(license).toContain('Pictogrammers')
    expect(license).toContain('SIL Open Font License')
  })
})
