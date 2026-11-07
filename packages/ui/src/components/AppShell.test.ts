import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { describe, expect, it } from 'vitest'
import AppShell from './AppShell.vue'

function mountShell(props: Record<string, unknown> = {}) {
  return mount(AppShell, {
    props: { title: 'Plan pielgrzymki', ...props },
    global: { plugins: [Quasar] },
  })
}

/** Ostatni stan szuflady zgłoszony przez komponent (albo wartość początkowa). */
function ostatniStanSzuflady(wrapper: VueWrapper): boolean {
  const emitted = wrapper.emitted('update:drawerOpen')
  const ostatni = emitted?.at(-1)?.[0]
  return typeof ostatni === 'boolean' ? ostatni : false
}

describe('AppShell', () => {
  it('pokazuje tytuł ekranu', () => {
    const wrapper = mountShell({ title: 'Śpiewnik' })

    expect(wrapper.text()).toContain('Śpiewnik')
  })

  it('nie pokazuje żadnego banera w stanie domyślnym', () => {
    const wrapper = mountShell()

    expect(wrapper.findAll('.q-banner')).toHaveLength(0)
  })

  it('pokazuje baner braku sieci', () => {
    const wrapper = mountShell({ offline: true })

    const banners = wrapper.findAll('.q-banner')
    expect(banners).toHaveLength(1)
    expect(banners[0]?.text()).toContain('Brak sieci')
  })

  it('pokazuje baner nowej wersji i emituje refresh po kliknięciu', async () => {
    const wrapper = mountShell({ updateAvailable: true })

    const banners = wrapper.findAll('.q-banner')
    expect(banners).toHaveLength(1)
    expect(banners[0]?.text()).toContain('nowa wersja')

    const button = wrapper.findAll('button').find((el) => el.text().includes('Odśwież'))
    expect(button).toBeDefined()
    await button?.trigger('click')

    expect(wrapper.emitted('refresh')).toHaveLength(1)
  })

  it('nie emituje refresh, gdy banera nowej wersji nie ma', () => {
    const wrapper = mountShell()

    expect(wrapper.emitted('refresh')).toBeUndefined()
  })

  it('przycisk menu przełącza stan szuflady', async () => {
    const wrapper = mountShell({ drawerOpen: false })
    const przed = ostatniStanSzuflady(wrapper)

    await wrapper.find('button[aria-label="Otwórz menu"]').trigger('click')

    expect(ostatniStanSzuflady(wrapper)).toBe(!przed)
  })

  it('przycisk menu ma etykietę dla czytników ekranowych', () => {
    const wrapper = mountShell()

    expect(wrapper.find('button[aria-label="Otwórz menu"]').exists()).toBe(true)
  })

  it('na desktopie szuflada jest stale otwarta', () => {
    const wrapper = mountShell({ drawerOpen: false })

    expect(wrapper.emitted('update:drawerOpen')).toEqual([[true]])
  })

  it('renderuje sloty: akcje, nawigację, treść i dolną nawigację', () => {
    const wrapper = mount(AppShell, {
      props: { title: 'Plan pielgrzymki' },
      slots: {
        actions: '<span data-testid="akcje">akcje</span>',
        drawer: '<span data-testid="nawigacja">nawigacja</span>',
        default: '<span data-testid="tresc">tresc</span>',
        'bottom-nav': '<span data-testid="dolna">dolna</span>',
      },
      global: { plugins: [Quasar] },
    })

    expect(wrapper.find('[data-testid="akcje"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="nawigacja"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="tresc"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="dolna"]').exists()).toBe(true)
  })
})
