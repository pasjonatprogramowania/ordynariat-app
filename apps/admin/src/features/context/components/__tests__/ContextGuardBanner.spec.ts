/**
 * Test negatywny E3-03: brak kontekstu pokazuje baner z akcją wyboru
 * pielgrzymki, a nie pusty ekran i nie żądanie do kolekcji uczestników.
 */
import { mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ContextGuardBanner from '../ContextGuardBanner.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  messages: {
    pl: {
      context: {
        missingHint: 'Wybierz pielgrzymkę, żeby zobaczyć jej dane.',
        choose: 'Wybierz pielgrzymkę',
      },
    },
  },
})

const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/pielgrzymki', name: 'admin-pilgrimages', component: { template: '<div />' } }],
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('ContextGuardBanner', () => {
  it('pokazuje akcję wyboru i nie wykonuje żadnego żądania', async () => {
    await router.push('/pielgrzymki')
    await router.isReady()
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    const wrapper = mount(ContextGuardBanner, {
      global: { plugins: [Quasar, i18n, router] },
    })

    expect(wrapper.find('[data-testid="admin-context-missing"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Wybierz pielgrzymkę')
    expect(wrapper.find('a').attributes('href')).toContain('pielgrzymki')
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
