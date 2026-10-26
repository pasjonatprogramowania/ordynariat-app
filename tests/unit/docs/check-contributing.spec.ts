import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkContributing } from '../../../scripts/check-contributing.mjs'

const header = '## Procedury krok po kroku\n\n'

const fullBody = (steps: string[], tail = '**Dowód:** zrzut ekranu z DevTools.\n') =>
  `**Cel:** Przywrócić świeżą wersję aplikacji w przeglądarce.\n\n${steps.join('\n')}\n\n${tail}`

const writeFixture = (content: string): string => {
  const dir = mkdtempSync(join(tmpdir(), 'check-contributing-'))
  const file = join(dir, 'CONTRIBUTING.md')
  writeFileSync(file, content)
  return file
}

describe('checkContributing', () => {
  it('procedura bez kroków → 1', () => {
    const file = writeFixture(
      `${header}### Procedura 1 — Service worker serwuje starą wersję\n\n**Cel:** Coś naprawić.\n\n**Dowód:** zrzut ekranu.\n`,
    )
    const result = checkContributing({ file })
    expect(result.procedures).toHaveLength(1)
    expect(result.code).toBe(1)
  })

  it('procedura z dwoma krokami → 1', () => {
    const file = writeFixture(
      `${header}### Procedura 1 — Service worker serwuje starą wersję\n\n${fullBody([
        '1. Otwórz DevTools (`F12`) w pliku `apps/web/src/main.ts`.',
        '2. Wykonaj `npm run build` i sprawdź wynik.',
      ])}`,
    )
    expect(checkContributing({ file }).code).toBe(1)
  })

  it('procedura bez dowodu → 1', () => {
    const file = writeFixture(
      `${header}### Procedura 1 — Service worker serwuje starą wersję\n\n${fullBody(
        [
          '1. Otwórz DevTools (`F12`) w pliku `apps/web/src/main.ts`.',
          '2. Wykonaj `npm run build` i sprawdź wynik.',
          '3. Odśwież stronę (`Ctrl+Shift+R`) i porównaj z `apps/web/dist/index.html`.',
        ],
        '',
      )}`,
    )
    expect(checkContributing({ file }).code).toBe(1)
  })

  it('kompletna procedura → 0', () => {
    const file = writeFixture(
      `${header}### Procedura 1 — Service worker serwuje starą wersję\n\n${fullBody([
        '1. Otwórz DevTools (`F12`) w pliku `apps/web/src/main.ts`.',
        '2. Wykonaj `npm run build` i sprawdź wynik.',
        '3. Odśwież stronę (`Ctrl+Shift+R`) i porównaj z `apps/web/dist/index.html`.',
      ])}`,
    )
    const result = checkContributing({ file })
    expect(result.errors).toEqual([])
    expect(result.code).toBe(0)
  })
})
