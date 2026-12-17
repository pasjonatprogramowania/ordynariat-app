import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import type { Barre, Finger } from 'svguitar'
import { describe, expect, it } from 'vitest'
import ChordDiagram from './ChordDiagram.vue'

const fingers: Finger[] = [
  [2, 3],
  [3, 2],
  [1, 2],
]
const barres: Barre[] = []

function mountChord(props: Record<string, unknown> = {}) {
  return mount(ChordDiagram, {
    props: { chord: 'D', fingers, barres, ...props },
    global: { plugins: [Quasar] },
  })
}

describe('ChordDiagram', () => {
  it('rysuje diagram chwytu', () => {
    const wrapper = mountChord()

    expect(wrapper.find('svg').exists()).toBe(true)
    expect(wrapper.find('.q-chip').exists()).toBe(false)
  })

  it('chwyt powyżej 4. progu (D#) rysuje palce i barré w oknie od 6. progu (#573)', () => {
    const wrapper = mountChord({
      chord: 'D#',
      fingers: [
        [4, 8],
        [3, 8],
        [2, 8],
      ],
      barres: [{ fromString: 6, toString: 1, fret: 6 }],
    })

    const svg = wrapper.find('svg')
    expect(svg.findAll('[class*="finger-fret-2"]').length).toBeGreaterThan(0)
    expect(svg.findAll('[class*="barre-fret-0"]').length).toBeGreaterThan(0)
    expect(svg.text()).toContain('6')
  })

  it('pokazuje etykietę zamiast pustego miejsca, gdy brak danych chwytu', () => {
    const wrapper = mountChord({ fingers: undefined, chord: 'F#' })

    expect(wrapper.find('svg').exists()).toBe(false)
    expect(wrapper.find('.q-chip').text()).toBe('F#')
  })

  it('przerysowuje diagram przy zmianie chwytu', async () => {
    const wrapper = mountChord()

    await wrapper.setProps({ chord: 'G' })

    expect(wrapper.find('svg').exists()).toBe(true)
    expect(wrapper.find('svg').text()).toContain('G')
  })

  it('opis diagramu odpowiada nazwie chwytu', () => {
    const wrapper = mountChord()

    expect(wrapper.find('[role="img"]').attributes('aria-label')).toBe('Chwyt D')
  })

  it('oznacza diagram i fallback atrybutami dla E2E (issue #573)', () => {
    const wrapper = mountChord()

    const diagram = wrapper.get('[data-testid="chord-diagram"]')
    expect(diagram.attributes('data-chord')).toBe('D')
    expect(wrapper.find('[data-testid="chord-fallback"]').exists()).toBe(false)

    const fallback = mountChord({ chord: 'Hm7', fingers: undefined })
    expect(fallback.get('[data-testid="chord-fallback"]').attributes('data-chord')).toBe('Bm7')
  })

  it('wrapper skaluje się płynnie (klasy responsywne dla gitary)', () => {
    const wrapper = mountChord({ instrument: 'guitar' })
    const item = wrapper.find('.utd-chord-diagram-item')

    expect(item.exists()).toBe(true)
    expect(item.classes()).toContain('utd-chord-diagram-item--guitar')
    expect(wrapper.find('.utd-chord-diagram--guitar').exists()).toBe(true)
    // SVG wypełnia wrapper - proporcje zachowuje height: auto z CSS.
    expect(wrapper.find('.utd-chord-diagram svg').exists()).toBe(true)
  })

  it('ukulele ma węższy limit szerokości niż gitara (proporcje 4:3)', () => {
    const wrapper = mountChord({ instrument: 'ukulele' })
    const item = wrapper.find('.utd-chord-diagram-item')

    expect(item.classes()).toContain('utd-chord-diagram-item--ukulele')
    expect(wrapper.find('.utd-chord-diagram--ukulele').exists()).toBe(true)
    expect(wrapper.find('.utd-chord-diagram svg').exists()).toBe(true)
  })
})

/*
 * Rozmiary są w CSS, którego jsdom nie liczy, więc sprawdzamy deklaracje w bloku
 * `<style scoped>` komponentu (tak samo jak w SongView.spec.ts).
 */
/** Testy działają z katalogu repo i z packages/ui, więc szukamy pliku w obu miejscach. */
const componentSource = [
  resolve(process.cwd(), 'src/components/ChordDiagram.vue'),
  resolve(process.cwd(), 'packages/ui/src/components/ChordDiagram.vue'),
].find((path) => existsSync(path))
const componentStyles =
  (componentSource ? readFileSync(componentSource, 'utf8') : '')
    .split('<style scoped>')[1]
    ?.replace(/\/\*[\s\S]*?\*\//g, '') ?? ''

/** Deklaracje CSS jednego selektora z bloku stylu (dopasowanie dokładne, bez komentarzy). */
function declarationsFor(selector: string): string {
  return [...componentStyles.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, rule]) => rule?.trim() === selector)
    .map(([, , body]) => body ?? '')
    .join(';')
}

describe('rozmiar diagramu i cel dotykowy (issue #435)', () => {
  it('rysunek gitary jest o połowę mniejszy: max 48 px zamiast 96 px', () => {
    expect(declarationsFor('.utd-chord-diagram')).toMatch(/max-width:\s*clamp\(28px,\s*9vw,\s*48px\)/)
  })

  it('rysunek ukulele jest o połowę mniejszy: max 36 px zamiast 72 px', () => {
    expect(declarationsFor('.utd-chord-diagram-item--ukulele .utd-chord-diagram')).toMatch(
      /max-width:\s*clamp\(21px,\s*6\.75vw,\s*36px\)/,
    )
  })

  it('obszar kliknięcia ma co najmniej 44x44 px, także gdy rysunek jest mniejszy', () => {
    const hit = declarationsFor('.utd-chord-diagram-hit')

    expect(hit).toMatch(/min-width:\s*44px/)
    expect(hit).toMatch(/min-height:\s*44px/)
  })

  it('element diagramu nie zwęża obszaru kliknięcia poniżej 44 px', () => {
    expect(declarationsFor('.utd-chord-diagram-item')).toMatch(/max-width:\s*clamp\(44px,\s*9vw,\s*48px\)/)
    expect(declarationsFor('.utd-chord-diagram-item--ukulele')).toMatch(/max-width:\s*44px/)
  })
})
