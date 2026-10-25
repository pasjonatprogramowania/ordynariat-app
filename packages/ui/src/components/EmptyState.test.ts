import { mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { describe, expect, it } from 'vitest'
import EmptyState from './EmptyState.vue'

function mountEmpty(props: Record<string, unknown> = {}, slots = {}) {
  return mount(EmptyState, {
    props: { title: 'Brak modlitw', ...props },
    slots,
    global: { plugins: [Quasar] },
  })
}

describe('EmptyState', () => {
  it('pokazuje tytuł i opis', () => {
    const wrapper = mountEmpty({
      description: 'Nie znaleziono modlitw dla tej kategorii.',
    })

    expect(wrapper.text()).toContain('Brak modlitw')
    expect(wrapper.text()).toContain('Nie znaleziono modlitw')
  })

  it('nie pokazuje opisu, gdy go nie podano', () => {
    const wrapper = mountEmpty()

    expect(wrapper.text()).not.toContain('Nie znaleziono')
  })

  it('pokazuje ikonę w awatarze', () => {
    const wrapper = mountEmpty({ icon: 'mdi-music-off' })

    expect(wrapper.find('.q-avatar').exists()).toBe(true)
  })

  it('nie pokazuje awatara bez ikony', () => {
    const wrapper = mountEmpty()

    expect(wrapper.find('.q-avatar').exists()).toBe(false)
  })

  it('pokazuje przycisk akcji i emituje action', async () => {
    const wrapper = mountEmpty({ actionLabel: 'Dodaj modlitwę' })

    const button = wrapper.findAll('button').find((el) => el.text().includes('Dodaj'))
    expect(button).toBeDefined()
    await button?.trigger('click')

    expect(wrapper.emitted('action')).toHaveLength(1)
  })

  it('nie pokazuje przycisku bez actionLabel', () => {
    const wrapper = mountEmpty()

    expect(wrapper.findAll('button')).toHaveLength(0)
    expect(wrapper.emitted('action')).toBeUndefined()
  })

  it('slot akcji ma pierwszeństwo przed domyślnym przyciskiem', () => {
    const wrapper = mountEmpty(
      { actionLabel: 'Domyślna' },
      { default: '<button data-testid="wlasna">Własna</button>' },
    )

    expect(wrapper.find('[data-testid="wlasna"]').exists()).toBe(true)
    expect(wrapper.findAll('button').some((el) => el.text().includes('Domyślna'))).toBe(false)
  })
})
