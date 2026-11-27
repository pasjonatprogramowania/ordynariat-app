import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const STYLES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'quasar-styles.sass')

describe('quasar-styles.sass', () => {
  it('importuje helper .scroll, bo QDrawer nadaje go swojej treści', () => {
    const sass = readFileSync(STYLES, 'utf8')

    expect(sass).toContain('quasar/src/css/core/mouse.sass')
  })

  it('importuje QLinearProgress, bo karta obecności na czacie używa paska postępu', () => {
    const sass = readFileSync(STYLES, 'utf8')

    expect(sass).toContain('quasar/src/components/linear-progress/QLinearProgress.sass')
  })
})
