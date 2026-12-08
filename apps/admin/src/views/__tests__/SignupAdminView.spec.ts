import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QInput, QToggle, Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { useAdminViewModeStore } from '@/stores/viewMode'
import SignupAdminView from '../SignupAdminView.vue'

/** Powiadomienie po zapisie nie jest przedmiotem tych testów - atrapa zamiast pełnego Notify. */
vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

const quasarComponents = { QBanner, QBtn, QInput, QToggle }

const { contextState, repos } = vi.hoisted(() => {
  /** Daty okna zapisów są opcjonalne (brak ograniczenia), więc typ mówi to wprost zamiast rzutowania. */
  const active: {
    id: string
    name: string
    enrollmentOpen: boolean
    enrollmentOpensAt?: string
    enrollmentClosesAt?: string
    updatedAt: string
  } = { id: 'p1', name: 'Pielgrzymka A', enrollmentOpen: false, updatedAt: '2026-01-01T10:00:00.000Z' }
  return {
    contextState: {
      available: [{ id: 'p1', name: 'Pielgrzymka A' }],
      activeId: 'p1',
      active,
      syncFromRoute: vi.fn(),
      load: vi.fn().mockResolvedValue(undefined),
    },
    repos: {
      pilgrimages: { update: vi.fn() },
    },
  }
})

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => ({ canEdit: true, isStaff: true }),
  adminRepos: repos,
}))

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => contextState,
}))

async function mountView(mode: 'edit' | 'preview') {
  setActivePinia(createPinia())
  useAdminViewModeStore().setMode(mode)
  const wrapper = mount(SignupAdminView, {
    global: { plugins: [Quasar, i18n], components: quasarComponents },
  })
  await flushPromises()
  return wrapper
}

describe('SignupAdminView - zapisy na aktywną pielgrzymkę', () => {
  beforeEach(() => {
    contextState.active.enrollmentOpen = false
    contextState.active.enrollmentOpensAt = undefined
    contextState.active.enrollmentClosesAt = undefined
    repos.pilgrimages.update.mockReset()
    repos.pilgrimages.update.mockResolvedValue({
      ok: true,
      data: { ...contextState.active, enrollmentOpen: true },
    })
  })

  it('wyczyszczona data zapisu wysyła pusty ciąg, żeby serwer ją skasował (nie zostaje stara)', async () => {
    contextState.active.enrollmentClosesAt = '2026-03-01T00:00:00Z'
    const wrapper = await mountView('edit')
    await wrapper.find('[data-testid="admin-signup-closes-at"]').setValue('')
    await wrapper.find('[data-testid="admin-signup-save"]').trigger('click')
    await flushPromises()
    expect(repos.pilgrimages.update).toHaveBeenCalledWith(
      'p1',
      expect.objectContaining({ enrollmentClosesAt: '' }),
      expect.anything(),
    )
  })

  it('przełącznik pokazuje aktualny stan zapisów', async () => {
    const wrapper = await mountView('edit')
    expect(wrapper.findComponent(QToggle).props('modelValue')).toBe(false)
  })

  it('zapis zmienia tylko pola zapisów i przekazuje czas ostatniej zmiany (blokada współbieżności)', async () => {
    const wrapper = await mountView('edit')
    wrapper.findComponent(QToggle).vm.$emit('update:modelValue', true)
    await wrapper.find('[data-testid="admin-signup-save"]').trigger('click')
    await flushPromises()
    expect(repos.pilgrimages.update).toHaveBeenCalledWith(
      'p1',
      expect.objectContaining({ enrollmentOpen: true }),
      { expectedUpdatedAt: '2026-01-01T10:00:00.000Z' },
    )
  })

  it('błąd zapisu pokazuje komunikat, a stan formularza zostaje', async () => {
    repos.pilgrimages.update.mockResolvedValue({
      ok: false,
      error: { message: 'Konflikt danych' },
    })
    const wrapper = await mountView('edit')
    wrapper.findComponent(QToggle).vm.$emit('update:modelValue', true)
    await wrapper.find('[data-testid="admin-signup-save"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="admin-signup-error"]').text()).toContain('Konflikt danych')
    expect(wrapper.findComponent(QToggle).props('modelValue')).toBe(true)
  })

  it('w trybie podglądu przełącznik jest zablokowany i nie ma przycisku zapisu', async () => {
    const wrapper = await mountView('preview')
    expect(wrapper.findComponent(QToggle).props('disable')).toBe(true)
    expect(wrapper.find('[data-testid="admin-signup-save"]').exists()).toBe(false)
  })
})
