/**
 * Podgląd aktualności w panelu opiekuna (bez prawa edycji) oraz ogłaszanie
 * aktualności na czacie pielgrzymki (pin + wiadomość z linkiem).
 */
import { flushPromises, mount } from '@vue/test-utils'
import {
  QBadge,
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QCheckbox,
  QDialog,
  QIcon,
  QSeparator,
  QTable,
  QTd,
  Quasar,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import NewsView from '../NewsView.vue'

const { sessionState, contextState, repos, chatState } = vi.hoisted(() => ({
  sessionState: {
    canEdit: false,
    isStaff: true,
    user: { id: 'u-op', name: 'Ola Opiekun', email: 'opiekun@example.com', role: 'opiekun' },
  },
  contextState: {
    available: [{ id: 'p1', name: 'Pielgrzymka A' }],
    activeId: 'p1',
    active: { id: 'p1', name: 'Pielgrzymka A' },
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
  repos: {
    news: {
      listPage: vi.fn(),
      remove: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
      createWithFiles: vi.fn(),
    },
    groups: { list: vi.fn().mockResolvedValue({ ok: true, data: [] }) },
  },
  chatState: {
    rooms: [] as Array<{ id: string; roomType: string; pilgrimage: string }>,
    loadRooms: vi.fn().mockResolvedValue(undefined),
    sendText: vi.fn(),
    createPin: vi.fn(),
  },
}))

chatState.sendText.mockResolvedValue({ ok: true, data: { id: 'm-new' } })
chatState.createPin.mockResolvedValue({ ok: true, data: { id: 'pin-new' } })

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

vi.mock('@/composables/useResponsiveTable', async () => {
  const { ref } = await import('vue')
  const g = globalThis as unknown as { __newsGrid?: { value: boolean } }
  g.__newsGrid = g.__newsGrid ?? ref(false)
  return {
    useResponsiveTable: () => ({
      rowsPerPage: { value: 25 },
      rowsPerPageOptions: [25],
      isGrid: g.__newsGrid,
    }),
  }
})

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => sessionState,
  adminRepos: repos,
  adminClient: { authToken: '', ensureFileToken: vi.fn(async () => 'file-tok-123') },
}))

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => contextState,
}))

vi.mock('@/stores/chat', () => ({
  useAdminChatStore: () => chatState,
}))

const newsItem = (id: string, title: string) => ({
  id,
  pilgrimage: 'p1',
  title,
  body: `Treść: ${title}`,
  excerpt: `Skrót: ${title}`,
  isPublished: false,
  publishedAt: '2026-05-01 08:00:00.000Z',
  authorName: 'Ola Opiekun',
})

async function mountView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/admin/:id/news', name: 'admin-news', component: NewsView }],
  })
  await router.push('/admin/p1/news')
  await router.isReady()
  const wrapper = mount(NewsView, {
    global: {
      plugins: [Quasar, i18n, router],
      components: {
        QBadge,
        QBanner,
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QCheckbox,
        QDialog,
        QIcon,
        QSeparator,
        QTable,
        QTd,
      },
    },
  })
  await flushPromises()
  return wrapper
}

describe('NewsView - podglad i publikacja na czacie', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    document.body.innerHTML = ''
    sessionState.canEdit = false
    sessionState.isStaff = true
    repos.news.listPage.mockReset()
    repos.news.listPage.mockResolvedValue({
      ok: true,
      data: { items: [newsItem('n1', 'Wymarsz o 9')], totalItems: 1, page: 1 },
    })
    chatState.rooms = [{ id: 'r-pg', roomType: 'pilgrimage', pilgrimage: 'p1' }]
    chatState.loadRooms.mockClear()
    chatState.sendText.mockClear()
    chatState.createPin.mockClear()
  })

  afterEach(() => {
    // Quasar planuje przejścia dialogów timerami; bez wyczyszczenia odpalają się
    // po zamknięciu środowiska testu (ReferenceError: document is not defined).
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('opiekun widzi podglad tresci bez prawa edycji', async () => {
    const wrapper = await mountView()
    expect(wrapper.find('[data-testid="admin-news-preview"]').exists()).toBe(true)
    expect(wrapper.findAllComponents(QBtn).filter((b) => b.props('icon') === 'mdi-pencil')).toHaveLength(0)

    await wrapper.get('[data-testid="admin-news-preview"]').trigger('click')
    await flushPromises()

    const dialog = document.body.querySelector('[data-testid="admin-news-preview-dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.textContent).toContain('Wymarsz o 9')
    expect(dialog?.textContent).toContain('Treść: Wymarsz o 9')
    expect(dialog?.textContent).toContain('Skrót: Wymarsz o 9')
    wrapper.unmount()
  })

  it('ogloszenie wysyla link i przypina wiadomosc w pokoju pielgrzymki', async () => {
    const wrapper = await mountView()
    await wrapper.get('[data-testid="admin-news-announce"]').trigger('click')
    await flushPromises()

    expect(chatState.sendText).toHaveBeenCalledTimes(1)
    const [roomId, text] = chatState.sendText.mock.calls[0] as [string, string]
    expect(roomId).toBe('r-pg')
    expect(text).toContain('Wymarsz o 9')
    expect(text).toContain('/aktualnosci?news=n1')

    expect(chatState.createPin).toHaveBeenCalledTimes(1)
    const [pinRoom, pin] = chatState.createPin.mock.calls[0] as [string, Record<string, unknown>]
    expect(pinRoom).toBe('r-pg')
    expect(pin.kind).toBe('announcement')
    expect(pin.message).toBe('m-new')
    expect(pin.title).toBe('Wymarsz o 9')
    wrapper.unmount()
  })
})
