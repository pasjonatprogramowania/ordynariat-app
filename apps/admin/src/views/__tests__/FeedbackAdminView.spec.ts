import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QItem, QItemLabel, QItemSection, QList, QToggle, Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { useAdminViewModeStore } from '@/stores/viewMode'
import FeedbackAdminView from '../FeedbackAdminView.vue'

const quasarComponents = {
  QBanner,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
  QToggle,
}

const { repos } = vi.hoisted(() => ({
  repos: {
    feedback: {
      settings: vi.fn(),
      listPage: vi.fn(),
      setAnonymousEnabled: vi.fn(),
    },
  },
}))

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => ({ canEdit: true, isStaff: true }),
  adminRepos: repos,
}))

const survey = (id: string, message: string) => ({
  id,
  source: 'anonymous_survey',
  category: 'pilgrimage_opinion',
  message,
  createdAt: '2026-06-01T10:00:00.000Z',
})

async function mountView(mode: 'edit' | 'preview') {
  setActivePinia(createPinia())
  useAdminViewModeStore().setMode(mode)
  const wrapper = mount(FeedbackAdminView, {
    global: { plugins: [Quasar, i18n], components: quasarComponents },
  })
  await flushPromises()
  return wrapper
}

describe('FeedbackAdminView - opinie anonimowe', () => {
  beforeEach(() => {
    repos.feedback.settings.mockReset()
    repos.feedback.listPage.mockReset()
    repos.feedback.setAnonymousEnabled.mockReset()
    repos.feedback.settings.mockResolvedValue({ ok: true, data: { anonymousEnabled: true } })
    repos.feedback.listPage.mockResolvedValue({
      ok: true,
      data: { items: [survey('f1', 'Dobra organizacja')], totalItems: 1 },
    })
    repos.feedback.setAnonymousEnabled.mockResolvedValue({
      ok: true,
      data: { anonymousEnabled: false },
    })
  })

  it('data wpisu w formacie PocketBase (spacja zamiast T) pokazuje się tak jak w reszcie panelu', async () => {
    repos.feedback.listPage.mockResolvedValue({
      ok: true,
      data: {
        items: [{ ...survey('f2', 'Uwaga'), createdAt: '2026-06-01 10:00:00.000Z' }],
        totalItems: 1,
      },
    })
    const wrapper = await mountView('edit')
    expect(wrapper.find('[data-testid="admin-feedback-item"]').text()).toContain('01.06.2026')
  })

  it('przełącznik odzwierciedla zapisany stan ustawień', async () => {
    const wrapper = await mountView('edit')
    const toggle = wrapper.findComponent(QToggle)
    expect(toggle.exists()).toBe(true)
    expect(toggle.props('modelValue')).toBe(true)
  })

  it('zmiana przełącznika zapisuje ustawienie w repozytorium', async () => {
    const wrapper = await mountView('edit')
    wrapper.findComponent(QToggle).vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(repos.feedback.setAnonymousEnabled).toHaveBeenCalledWith(false)
  })

  it('w trybie podglądu przełącznik jest zablokowany i nic nie zapisuje', async () => {
    const wrapper = await mountView('preview')
    const toggle = wrapper.findComponent(QToggle)
    expect(toggle.props('disable')).toBe(true)
    toggle.vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(repos.feedback.setAnonymousEnabled).not.toHaveBeenCalled()
  })

  it('lista pokazuje treść ankiet z panelu (tylko odczyt)', async () => {
    const wrapper = await mountView('edit')
    const rows = wrapper.findAll('[data-testid="admin-feedback-item"]')
    expect(rows).toHaveLength(1)
    expect(rows[0]?.text()).toContain('Dobra organizacja')
    expect(repos.feedback.listPage).toHaveBeenCalled()
  })

  it('bez ankiet pokazuje stan pusty zamiast pustej listy', async () => {
    repos.feedback.listPage.mockResolvedValue({ ok: true, data: { items: [], totalItems: 0 } })
    const wrapper = await mountView('edit')
    expect(wrapper.find('[data-testid="admin-feedback-empty"]').exists()).toBe(true)
  })
})
