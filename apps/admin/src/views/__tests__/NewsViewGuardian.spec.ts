/**
 * NewsView dla opiekuna (ADR-0042): read-only + dodawanie aktualności
 * (edycja/usuwanie/import/bulk ukryte, lista i tworzenie działają).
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
  QSelect,
  QSeparator,
  QTable,
  QTd,
  Quasar,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import BulkActionsBar from '@/components/BulkActionsBar.vue'
import NewsView from '../NewsView.vue'

const { sessionState, contextState, repos } = vi.hoisted(() => ({
  sessionState: {
    repos: null as unknown,
    canEdit: false,
    isStaff: true,
    user: { id: 'u-op', email: 'opiekun@example.com', role: 'opiekun' },
  },
  contextState: {
    available: [{ id: 'p1', name: 'Pielgrzymka A' }],
    activeId: 'p1',
    active: { id: 'p1', name: 'Pielgrzymka A' },
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
  repos: {
    news: { listPage: vi.fn(), remove: vi.fn(), update: vi.fn(), create: vi.fn() },
    groups: { list: vi.fn().mockResolvedValue({ ok: true, data: [] }) },
  },
}))

sessionState.repos = repos

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

vi.mock('@/composables/useResponsiveTable', async () => {
  const { ref } = await import('vue')
  const g = globalThis as unknown as { __newsGuardianGrid?: { value: boolean } }
  g.__newsGuardianGrid = g.__newsGuardianGrid ?? ref(false)
  const isGrid = g.__newsGuardianGrid
  return {
    useResponsiveTable: () => ({
      rowsPerPage: { value: 25 },
      rowsPerPageOptions: [25],
      isGrid,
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

const newsItem = (id: string, title: string) => ({
  id,
  pilgrimage: 'p1',
  title,
  body: `Treść ${title}`,
  isPublished: true,
  publishedAt: '2026-05-01',
})

async function mountAsGuardian() {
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
        QSelect,
        QSeparator,
        QTable,
        QTd,
      },
      stubs: { NewsFormDialog: true },
    },
  })
  await flushPromises()
  return wrapper
}

describe('NewsView - opiekun (ADR-0042)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    document.body.innerHTML = ''
    repos.news.listPage.mockReset()
    repos.news.listPage.mockResolvedValue({
      ok: true,
      data: { items: [newsItem('n1', 'Ogłoszenie A'), newsItem('n2', 'Ogłoszenie B')] },
    })
  })

  it('odczyt działa: lista ogłoszeń widoczna', async () => {
    const wrapper = await mountAsGuardian()
    const rows = wrapper.findComponent(QTable).props('rows') as unknown[]
    expect(rows).toHaveLength(2)
    wrapper.unmount()
  })

  it('brak przycisków edycji/usuwania w wierszach', async () => {
    const wrapper = await mountAsGuardian()
    const tableButtons = wrapper.findComponent(QTable).findAllComponents(QBtn)
    expect(tableButtons.filter((b) => b.props('icon') === 'mdi-pencil')).toHaveLength(0)
    expect(tableButtons.filter((b) => b.props('icon') === 'mdi-delete')).toHaveLength(0)
    wrapper.unmount()
  })

  it('brak importu i paska akcji zbiorczych, dodawanie zostaje', async () => {
    const wrapper = await mountAsGuardian()
    expect(wrapper.find('[data-testid="admin-news-import-open"]').exists()).toBe(false)
    expect(wrapper.findComponent(BulkActionsBar).exists()).toBe(false)
    const addButtons = wrapper.findAllComponents(QBtn).filter((b) => b.props('icon') === 'mdi-plus')
    expect(addButtons.length).toBeGreaterThan(0)
    wrapper.unmount()
  })

  it('negatywny: przycisk Usuń nie istnieje nigdzie w widoku', async () => {
    const wrapper = await mountAsGuardian()
    const deleteButtons = wrapper
      .findAllComponents(QBtn)
      .filter((b) => b.props('icon') === 'mdi-delete' || b.props('color') === 'negative')
    expect(deleteButtons).toHaveLength(0)
    wrapper.unmount()
  })
})
