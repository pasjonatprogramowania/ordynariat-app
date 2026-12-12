/**
 * Globalny tryb Podgląd ↔ Edycja (issue #337, S3.6).
 *
 * Sprawdza wszystkie pięć widoków treści (pieśni, modlitwy, plan, aktualności,
 * dokumenty) oraz widok wyłączony z przełącznika (uczestnicy, niezmiennik I6).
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
  QChip,
  QDialog,
  QIcon,
  QImg,
  QInput,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
  QOptionGroup,
  QSelect,
  QSeparator,
  QTable,
  QTd,
  QToggle,
  QTooltip,
  Quasar,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, type RouteComponent } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { useAdminViewModeStore } from '@/stores/viewMode'
import SongsView from '../SongsView.vue'
import PrayersView from '../PrayersView.vue'
import PlanAdminView from '../PlanAdminView.vue'
import NewsView from '../NewsView.vue'
import DocumentsView from '../DocumentsView.vue'
import ParticipantsView from '../ParticipantsView.vue'

const { sessionState, contextState, repos, chatState } = vi.hoisted(() => ({
  sessionState: { canEdit: true, isStaff: true, user: null as unknown },
  contextState: {
    available: [{ id: 'p1', name: 'Pielgrzymka A' }],
    activeId: 'p1',
    active: { id: 'p1', name: 'Pielgrzymka A' },
    hasContext: true,
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
  repos: {
    songs: { page: vi.fn(), categories: vi.fn() },
    prayers: { page: vi.fn(), categories: vi.fn() },
    planDays: { list: vi.fn() },
    events: { list: vi.fn() },
    news: { listPage: vi.fn() },
    documents: { listPage: vi.fn() },
    participants: { listPage: vi.fn(), getById: vi.fn(), remove: vi.fn(), create: vi.fn() },
    groups: { list: vi.fn(), assignParticipants: vi.fn() },
  },
  chatState: {
    rooms: [] as Array<{ id: string; roomType: string; pilgrimage: string }>,
    loadRooms: vi.fn().mockResolvedValue(undefined),
    sendText: vi.fn(),
    createPin: vi.fn(),
  },
}))

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

vi.mock('@/composables/useResponsiveTable', () => ({
  useResponsiveTable: () => ({
    rowsPerPage: { value: 25 },
    rowsPerPageOptions: [10, 25, 50, 100],
    isGrid: false,
  }),
}))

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

const song = (id: string, title: string, isPublished: boolean) => ({
  id,
  pilgrimage: 'p1',
  slug: id,
  title,
  category: 'Uwielbienie',
  lines: [{ text: 'Pan kiedyś stanął nad brzegiem', chords: '' }],
  isPublished,
  updatedAt: '2026-01-01T00:00:00.000Z',
})

const prayer = (id: string, title: string, isPublished: boolean) => ({
  id,
  pilgrimage: 'p1',
  slug: id,
  title,
  body: 'Treść modlitwy',
  isPublished,
  updatedAt: '2026-01-01T00:00:00.000Z',
})

const planDay = (id: string, dayNumber: number, title: string, isPublished: boolean) => ({
  id,
  pilgrimage: 'p1',
  dayNumber,
  date: '2026-05-01',
  title,
  route: 'Trasa',
  isPublished,
  updatedAt: '2026-01-01T00:00:00.000Z',
})

const planEvent = (id: string, day: string, title: string, startsAt: string) => ({
  id,
  pilgrimage: 'p1',
  day,
  title,
  type: 'inne',
  startsAt,
  placeName: 'Kościół',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

const newsItem = (id: string, title: string, isPublished: boolean) => ({
  id,
  pilgrimage: 'p1',
  title,
  body: `Treść: ${title}`,
  excerpt: `Skrót: ${title}`,
  isPublished,
  publishedAt: '2026-05-01T08:00:00.000Z',
})

const documentItem = (id: string, name: string, isPublished: boolean) => ({
  id,
  pilgrimage: 'p1',
  name,
  description: `Opis: ${name}`,
  isPublished,
  updatedAt: '2026-01-01T00:00:00.000Z',
})

const participant = (id: string, firstName: string, lastName: string) => ({
  id,
  pilgrimage: 'p1',
  firstName,
  lastName,
  status: 'confirmed',
  group: null,
  phone: '+48 000 000 000',
  email: `${id}@example.com`,
  createdAt: '2026-01-01T00:00:00.000Z',
})

const listPage = (items: unknown[]) => ({
  ok: true,
  data: { items, totalItems: items.length, page: 1, totalPages: 1 },
})

const enterPreview = (): void => useAdminViewModeStore().setMode('preview')
const enterEdit = (): void => useAdminViewModeStore().setMode('edit')

async function mountView(
  component: RouteComponent,
  path: string,
  name: string,
): Promise<ReturnType<typeof mount>> {
  const routePath = name === 'admin-participants' ? '/pielgrzymki/:id/uczestnicy' : '/admin/:id/' + name
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: routePath, name, component }],
  })
  await router.push(path)
  await router.isReady()
  const wrapper = mount(component, {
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
        QChip,
        QDialog,
        QIcon,
        QImg,
        QInput,
        QItem,
        QItemLabel,
        QItemSection,
        QList,
        QOptionGroup,
        QSelect,
        QSeparator,
        QTable,
        QTd,
        QToggle,
        QTooltip,
      },
      stubs: {
        SongFormDialog: true,
        PrayerFormDialog: true,
        NewsFormDialog: true,
        DocumentFormDialog: true,
        DayFormDialog: true,
        EventFormDialog: true,
        ImportDialog: true,
        MoveDialog: true,
        ExportDialog: true,
        ParticipantEditDialog: true,
        ParticipantCreateDialog: true,
        AssignParticipantsDialog: true,
      },
    },
  })
  await flushPromises()
  return wrapper
}

describe('Globalny tryb Podgląd - widoki treści', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    sessionState.canEdit = true
    sessionState.isStaff = true

    repos.songs.page.mockReset()
    repos.songs.categories.mockReset()
    repos.prayers.page.mockReset()
    repos.prayers.categories.mockReset()
    repos.planDays.list.mockReset()
    repos.events.list.mockReset()
    repos.news.listPage.mockReset()
    repos.documents.listPage.mockReset()
    repos.participants.listPage.mockReset()
    repos.groups.list.mockReset()
    contextState.syncFromRoute.mockClear()
    contextState.load.mockClear()

    repos.songs.page.mockResolvedValue(
      listPage([song('s1', 'Barka', true), song('s2', 'Pieśń szkic', false)]),
    )
    repos.songs.categories.mockResolvedValue({ ok: true, data: ['Uwielbienie'] })
    repos.prayers.page.mockResolvedValue(
      listPage([prayer('pr1', 'Ojcze nasz', true), prayer('pr2', 'Modlitwa szkic', false)]),
    )
    repos.prayers.categories.mockResolvedValue({ ok: true, data: ['Codzienne'] })
    repos.planDays.list.mockResolvedValue({
      ok: true,
      data: [planDay('d1', 1, 'Dzień pierwszy', true), planDay('d2', 2, 'Dzień szkic', false)],
    })
    repos.events.list.mockResolvedValue({
      ok: true,
      data: [
        planEvent('e1', 'd1', 'Msza poranna', '2026-05-01T08:00:00.000Z'),
        planEvent('e2', 'd2', 'Wydarzenie szkic', '2026-05-02T08:00:00.000Z'),
      ],
    })
    repos.news.listPage.mockResolvedValue(
      listPage([newsItem('n1', 'Ogłoszenie opublikowane', true), newsItem('n2', 'Ogłoszenie szkic', false)]),
    )
    repos.documents.listPage.mockResolvedValue(
      listPage([
        documentItem('doc1', 'Regulamin opublikowany', true),
        documentItem('doc2', 'Regulamin szkic', false),
      ]),
    )
    repos.participants.listPage.mockResolvedValue(listPage([participant('u1', 'Anna', 'Przykładowa')]))
    repos.groups.list.mockResolvedValue({ ok: true, data: [] })
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('SongsView: podgląd ukrywa akcje i pokazuje tylko opublikowane pieśni', async () => {
    enterPreview()
    const wrapper = await mountView(SongsView, '/admin/p1/songs', 'admin-songs')

    expect(wrapper.find('[data-testid="admin-songs-import-open"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-songs-select-all"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-songs-list"]').exists()).toBe(false)
    expect(wrapper.html()).toContain('Barka')
    expect(wrapper.html()).not.toContain('Pieśń szkic')
    wrapper.unmount()

    enterEdit()
    const editWrapper = await mountView(SongsView, '/admin/p1/songs', 'admin-songs')
    expect(editWrapper.find('[data-testid="admin-songs-import-open"]').exists()).toBe(true)
    expect(editWrapper.find('[data-testid="admin-songs-list"]').exists()).toBe(true)
    editWrapper.unmount()
  })

  it('PrayersView: podgląd ukrywa akcje i pokazuje tylko opublikowane modlitwy', async () => {
    enterPreview()
    const wrapper = await mountView(PrayersView, '/admin/p1/prayers', 'admin-prayers')

    expect(wrapper.find('[data-testid="admin-prayers-import-open"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-prayers-list"]').exists()).toBe(false)
    expect(wrapper.html()).toContain('Ojcze nasz')
    expect(wrapper.html()).not.toContain('Modlitwa szkic')
    wrapper.unmount()

    enterEdit()
    const editWrapper = await mountView(PrayersView, '/admin/p1/prayers', 'admin-prayers')
    expect(editWrapper.find('[data-testid="admin-prayers-import-open"]').exists()).toBe(true)
    editWrapper.unmount()
  })

  it('PlanAdminView: podgląd ukrywa akcje i pokazuje tylko opublikowane dni', async () => {
    enterPreview()
    const wrapper = await mountView(PlanAdminView, '/admin/p1/plan', 'admin-plan')

    expect(wrapper.find('[data-testid="admin-plan-publish"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-plan-add-event"]').exists()).toBe(false)
    expect(wrapper.html()).toContain('Msza poranna')
    expect(wrapper.html()).not.toContain('Wydarzenie szkic')
    wrapper.unmount()

    enterEdit()
    const editWrapper = await mountView(PlanAdminView, '/admin/p1/plan', 'admin-plan')
    expect(editWrapper.find('[data-testid="admin-plan-publish"]').exists()).toBe(true)
    expect(editWrapper.find('[data-testid="admin-plan-add-event"]').exists()).toBe(true)
    editWrapper.unmount()
  })

  it('NewsView: podgląd ukrywa akcje i pokazuje tylko opublikowane aktualności', async () => {
    enterPreview()
    const wrapper = await mountView(NewsView, '/admin/p1/news', 'admin-news')

    expect(wrapper.find('[data-testid="admin-news-create"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-news-import-open"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-news-list"]').exists()).toBe(false)
    expect(wrapper.html()).toContain('Ogłoszenie opublikowane')
    expect(wrapper.html()).not.toContain('Ogłoszenie szkic')
    wrapper.unmount()

    enterEdit()
    const editWrapper = await mountView(NewsView, '/admin/p1/news', 'admin-news')
    expect(editWrapper.find('[data-testid="admin-news-create"]').exists()).toBe(true)
    editWrapper.unmount()
  })

  it('DocumentsView: podgląd ukrywa akcje i pokazuje tylko opublikowane dokumenty', async () => {
    enterPreview()
    const wrapper = await mountView(DocumentsView, '/admin/p1/documents', 'admin-documents')

    expect(wrapper.find('[data-testid="admin-documents-create"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-documents-import-open"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-documents-list"]').exists()).toBe(false)
    expect(wrapper.html()).toContain('Regulamin opublikowany')
    expect(wrapper.html()).not.toContain('Regulamin szkic')
    wrapper.unmount()

    enterEdit()
    const editWrapper = await mountView(DocumentsView, '/admin/p1/documents', 'admin-documents')
    expect(editWrapper.find('[data-testid="admin-documents-create"]').exists()).toBe(true)
    editWrapper.unmount()
  })

  it('ParticipantsView: tryb podglądu nie dotyczy uczestników (I6)', async () => {
    enterPreview()
    const wrapper = await mountView(ParticipantsView, '/pielgrzymki/p1/uczestnicy', 'admin-participants')

    expect(wrapper.find('[data-testid="admin-participants-add"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="admin-participants-import-open"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="admin-export-open"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="admin-participants-table"]').exists()).toBe(true)
    wrapper.unmount()
  })
})
