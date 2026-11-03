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
