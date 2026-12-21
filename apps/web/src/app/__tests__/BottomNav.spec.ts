import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { QBadge, QRouteTab, QTabs, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import pl from '@/locales/pl.json'
import { chatUnreadTotal } from '@/stores/chatUnread'
import { usePinnedTabsStore } from '@/stores/pinnedTabs'
import { NAV_TABS } from '../navTabs'
import BottomNav from '../components/BottomNav.vue'

const session = reactive({ isAuthenticated: true })
const feedback = reactive({ anonymousEnabled: false })

vi.mock('@/stores/session', () => ({ useSessionStore: () => session }))
vi.mock('@/stores/feedback', () => ({ useFeedbackStore: () => feedback }))

const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl } })

/** Trasy z rejestru zakładek, żeby każda pozycja paska dało się rozwiązać. */
const makeRouter = () =>
  createRouter({
    history: createMemoryHistory(),
    routes: [
      ...NAV_TABS.map((t) => ({ path: `/${t.id}`, name: t.id, component: { template: '<div />' } })),
      { path: '/logowanie', name: 'logowanie', component: { template: '<div />' } },
    ],
  })

/** Jedna instancja Pinii dla komponentu i dla testu - inaczej store byłby inny. */
const mountNav = async () => {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = makeRouter()
  await router.push('/plan')
  await router.isReady()
  const wrapper = mount(BottomNav, {
    global: {
      plugins: [Quasar, i18n, router, pinia],
      components: { QTabs, QRouteTab, QBadge },
    },
  })
  await flushPromises()
  return wrapper
}

const labelsOf = (wrapper: ReturnType<typeof mount>) =>
  wrapper.findAll('[data-testid="bottom-nav"] .q-tab').map((t) => t.text().trim())

beforeEach(() => {
  localStorage.clear()
  session.isAuthenticated = true
  feedback.anonymousEnabled = false
  chatUnreadTotal.value = 0
})

describe('BottomNav', () => {
  it('umieszcza Modlitwy bezpośrednio obok Śpiewnika z zachowaniem 48px pola dotykowego', async () => {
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
      expect(tab.attributes('style') || '').toContain('min-height: 48px')
    }
  })

  it('nie pokazuje plomby gdy nie ma nieprzeczytanych wiadomości', async () => {
    const wrapper = await mountNav()
    expect(wrapper.find('[data-testid="bottom-nav-chat-badge"]').exists()).toBe(false)
  })

  it('pokazuje licznik nieprzeczytanych przy ikonie czatu', async () => {
    chatUnreadTotal.value = 7
    const wrapper = await mountNav()
    expect(wrapper.get('[data-testid="bottom-nav-chat-badge"]').text()).toBe('7')
  })

  it('obcina licznik do 99+ przy bardzo dużej liczbie', async () => {
    chatUnreadTotal.value = 250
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

  it('gość widzi tylko zakładki publiczne z przypięć', async () => {
    session.isAuthenticated = false
    const wrapper = await mountNav()
    expect(labelsOf(wrapper)).toEqual([pl.nav.prayers, pl.nav.songbook])
  })

  it('pokazuje zakładkę przypiętą w ustawieniach bez przeładowania strony', async () => {
    const wrapper = await mountNav()
    expect(labelsOf(wrapper)).not.toContain(pl.nav.documents)

    const store = usePinnedTabsStore()
    // Plan jest przypięty domyślnie, więc to odpięcie zwalnia miejsce pod Dokumenty.
    expect(store.togglePin('plan')).toMatchObject({ ok: true })
    expect(store.togglePin('dokumenty')).toMatchObject({ ok: true })
    await flushPromises()
    // Nowa przypięta zakładka trafia na koniec paska, a nie w miejsce z menu (ADR-0075).
    expect(labelsOf(wrapper)).toEqual([
      pl.nav.prayers,
      pl.nav.songbook,
      pl.nav.map,
      pl.nav.chat,
      pl.nav.documents,
    ])
  })

  it('znika z paska po utracie dostępu (wylogowanie)', async () => {
    const wrapper = await mountNav()
    expect(labelsOf(wrapper)).toContain(pl.nav.plan)

    session.isAuthenticated = false
    await flushPromises()
    expect(labelsOf(wrapper)).not.toContain(pl.nav.plan)
    expect(labelsOf(wrapper)).toEqual([pl.nav.prayers, pl.nav.songbook])
  })

  it('gość dostaje własny pasek, gdy zalogowany przypiął tylko zakładki wymagające logowania', async () => {
    const wrapper = await mountNav()
    const store = usePinnedTabsStore()
    // Zostawiamy tylko Plan (wymaga logowania), odpinając resztę - minimum 1 jest zachowane.
    store.togglePin('spiewnik')
    store.togglePin('mapa')
    store.togglePin('chat')
    store.togglePin('modlitwy')
    await flushPromises()
    expect(labelsOf(wrapper)).toEqual([pl.nav.plan])

    session.isAuthenticated = false
    await flushPromises()
    expect(labelsOf(wrapper)).toEqual([pl.nav.prayers, pl.nav.songbook])
  })

  it('pokazuje zakładki w kolejności zapisanej przez użytkownika, nie w kolejności menu (ADR-0075)', async () => {
    localStorage.setItem(
      'ordynariat:pinned-tabs:v1',
      JSON.stringify(['chat', 'plan', 'modlitwy', 'spiewnik', 'mapa']),
    )
    const wrapper = await mountNav()
    expect(labelsOf(wrapper)).toEqual([pl.nav.chat, pl.nav.plan, pl.nav.prayers, pl.nav.songbook, pl.nav.map])
  })

  it('siedem przypiętych zakładek: wszystkie są na pasku w kolejności zapisu (limit 7, ADR-0075)', async () => {
    localStorage.setItem(
      'ordynariat:pinned-tabs:v1',
      JSON.stringify(['msza', 'dokumenty', 'modlitwy', 'spiewnik', 'mapa', 'chat', 'plan']),
    )
    const wrapper = await mountNav()
    expect(labelsOf(wrapper)).toEqual([
      pl.nav.liveMass,
      pl.nav.documents,
      pl.nav.prayers,
      pl.nav.songbook,
      pl.nav.map,
      pl.nav.chat,
      pl.nav.plan,
    ])
  })
})
