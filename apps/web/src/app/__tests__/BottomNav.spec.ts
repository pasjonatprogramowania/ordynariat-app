import { flushPromises, mount } from '@vue/test-utils'
import { QBadge, QRouteTab, QTabs, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import pl from '@/locales/pl.json'
import BottomNav from '../components/BottomNav.vue'

const { chatState } = vi.hoisted(() => ({
  chatState: { totalUnread: 0 },
}))

vi.mock('@/stores/chat', () => ({
  useChatStore: () => chatState,
}))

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
      { path: '/logowanie', name: 'logowanie', component: { template: '<div />' } },
    ],
  })

const mountNav = async () => {
  const router = makeRouter()
  await router.push('/plan')
  await router.isReady()
  const wrapper = mount(BottomNav, {
    global: { plugins: [Quasar, i18n, router], components: { QTabs, QRouteTab, QBadge } },
  })
  await flushPromises()
  return wrapper
}

describe('BottomNav', () => {
  beforeEach(() => {
    chatState.totalUnread = 0
  })

  it('umieszcza Modlitwy bezpośrednio obok Śpiewnika z zachowaniem 44px pola dotykowego', async () => {
    const wrapper = await mountNav()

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

  it('nie pokazuje plomby gdy nie ma nieprzeczytanych wiadomości', async () => {
    const wrapper = await mountNav()
    expect(wrapper.find('[data-testid="bottom-nav-chat-badge"]').exists()).toBe(false)
  })

  it('pokazuje licznik nieprzeczytanych przy ikonie czatu', async () => {
    chatState.totalUnread = 7
    const wrapper = await mountNav()
    const badge = wrapper.get('[data-testid="bottom-nav-chat-badge"]')
    expect(badge.text()).toBe('7')
  })

  it('obcina licznik do 99+ przy bardzo dużej liczbie', async () => {
    chatState.totalUnread = 250
    const wrapper = await mountNav()
    expect(wrapper.get('[data-testid="bottom-nav-chat-badge"]').text()).toBe('99+')
  })

  it('nie zostawia aktywnego taba po przejściu na trasę spoza dolnego paska (np. logowanie)', async () => {
    const wrapper = await mountNav()
    await wrapper.vm.$router.push('/mapa')
    await flushPromises()
    expect(wrapper.find('.q-tab--active').exists()).toBe(true)

    await wrapper.vm.$router.push('/logowanie')
    await flushPromises()
    expect(wrapper.find('.q-tab--active').exists()).toBe(false)
  })
})
