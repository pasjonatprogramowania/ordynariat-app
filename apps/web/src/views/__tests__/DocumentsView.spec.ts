import { flushPromises, mount } from '@vue/test-utils'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import {
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QDialog,
  QIcon,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
  Quasar,
} from 'quasar'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import DocumentsView from '../DocumentsView.vue'

const { repos } = vi.hoisted(() => ({
  repos: { documents: { list: vi.fn() } },
}))

vi.mock('@/stores/session', () => ({
  useSessionStore: () => ({ isAuthenticated: true, loadRepos: async () => repos }),
}))

vi.mock('@/stores/pilgrimage', () => ({
  usePilgrimageStore: () => ({ active: { id: 'p1' } }),
}))

const QPageStub = { name: 'QPage', template: '<main class="q-page"><slot /></main>' }

async function mountDocumentsView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/dokumenty', name: 'dokumenty', component: DocumentsView },
      { path: '/dokumenty/druk/:id', name: 'dokument-druk', component: { template: '<div />' } },
      { path: '/logowanie', name: 'logowanie', component: { template: '<div />' } },
    ],
  })
  await router.push('/dokumenty')
  await router.isReady()

  const wrapper = mount(DocumentsView, {
    global: {
      plugins: [Quasar, i18n, router],
      components: {
        QBanner,
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QDialog,
        QIcon,
        QItem,
        QItemLabel,
        QItemSection,
        QList,
        QPage: QPageStub,
      },
    },
  })
  await flushPromises()
  return wrapper
}

describe('DocumentsView', () => {
  beforeEach(() => {
    repos.documents.list.mockReset()
  })

  it('renderuje wpis PDF z podglądem, drukiem i pobieraniem', async () => {
    repos.documents.list.mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'd1',
          pilgrimage: 'p1',
          name: 'Regulamin',
          description: 'Zasady marszu.',
          fileUrl: 'https://example.com/regulamin.pdf',
          isPublished: true,
        },
      ],
    })

    const wrapper = await mountDocumentsView()

    expect(repos.documents.list).toHaveBeenCalledWith('p1')
    expect(wrapper.text()).toContain('Regulamin')
    expect(wrapper.text()).toContain('Zasady marszu.')
    expect(wrapper.text()).toContain('Podgląd')
    expect(wrapper.text()).toContain('Drukuj')
    expect(wrapper.find('a[href="https://example.com/regulamin.pdf"]').exists()).toBe(true)
  })

  it('pusta lista pokazuje pusty stan', async () => {
    repos.documents.list.mockResolvedValue({ ok: true, data: [] })

    const wrapper = await mountDocumentsView()

    expect(repos.documents.list).toHaveBeenCalledWith('p1')
    expect(wrapper.findComponent(EmptyState).exists()).toBe(true)
    expect(wrapper.text()).toContain('Brak dokumentów dla tej pielgrzymki.')
  })

  it('wpis bez PDF nie ma podglądu ani druku, ale ma pobieranie', async () => {
    repos.documents.list.mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'd2',
          pilgrimage: 'p1',
          name: 'Zgoda RODO',
          description: 'Formularz.',
          fileUrl: 'https://example.com/zgoda.html',
          isPublished: true,
        },
      ],
    })

    const wrapper = await mountDocumentsView()

    expect(wrapper.text()).toContain('Zgoda RODO')
    expect(wrapper.text()).not.toContain('Podgląd')
    expect(wrapper.text()).not.toContain('Drukuj')
    expect(wrapper.find('a[href="https://example.com/zgoda.html"]').exists()).toBe(true)
  })
})
