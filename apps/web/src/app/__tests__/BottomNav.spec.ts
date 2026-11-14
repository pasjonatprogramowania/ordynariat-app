import { flushPromises, mount } from '@vue/test-utils'
import { QRouteTab, QTabs, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { describe, expect, it } from 'vitest'
import pl from '@/locales/pl.json'
import BottomNav from '../components/BottomNav.vue'

const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl } })

const makeRouter = () =>
  createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/plan', name: 'plan', component: { template: '<div />' } },
      { path: '/modlitwy', name: 'modlitwy', component: { template: '<div />' } },
      { path: '/spiewnik', name: 'spiewnik', component: { template: '<div />' } },
      { path: '/mapa', name: 'mapa', component: { template: '<div />' } },
      { path: '/chat', name: 'chat', component: { template: '<div />' } },
    ],
  })

describe('BottomNav', () => {
  it('umieszcza Modlitwy bezpośrednio obok Śpiewnika z zachowaniem 44px pola dotykowego', async () => {
    const router = makeRouter()
    await router.push('/plan')
    await router.isReady()

    const wrapper = mount(BottomNav, {
      global: { plugins: [Quasar, i18n, router], components: { QTabs, QRouteTab } },
    })
    await flushPromises()

    const tabs = wrapper.findAll('[data-testid="bottom-nav"] .q-tab')
    expect(tabs.length).toBe(5)
    const labels = tabs.map((t) => t.text().trim())
    const prayersIdx = labels.indexOf(pl.nav.prayers)
    const songbookIdx = labels.indexOf(pl.nav.songbook)
    expect(prayersIdx).toBeGreaterThan(-1)
    expect(songbookIdx).toBe(prayersIdx + 1)
    expect(labels[labels.length - 1]).toBe(pl.nav.chat)

    for (const tab of tabs) {
      expect(tab.attributes('style') || '').toContain('min-height: 44px')
    }
  })
})
