/**
 * ParticipantDetailView: minimalna informacja o zgodach (ADR-0101).
 *
 * Jedna linia z `consent_at` albo „Brak zgód” - bez rozbicia na typy,
 * wersji i źródła.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import ParticipantDetailView from '../ParticipantDetailView.vue'

const { repos, contextState } = vi.hoisted(() => ({
  repos: {
    participants: { getById: vi.fn() },
    pilgrimages: { getById: vi.fn() },
    groups: { list: vi.fn() },
    consents: { requestDeletion: vi.fn() },
  },
  contextState: {
    activeId: 'p1',
    active: { id: 'p1', name: 'Pielgrzymka A' },
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
}))

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => ({ canEdit: true }),
  adminRepos: repos,
}))

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => contextState,
}))

vi.mock('@/composables/useRefreshOnResume', () => ({
  useRefreshOnResume: vi.fn(),
}))

const participant = (overrides: Record<string, unknown> = {}) => ({
  id: 'u1',
  pilgrimage: 'p1',
  firstName: 'Jan',
  lastName: 'Testowy',
  email: 'jan@example.com',
  phone: '500100100',
  group: null,
  status: 'confirmed',
  birthDate: '1990-01-01',
  address: '',
  shirtSize: '',
  emergencyContactName: '',
  emergencyContactPhone: '',
  notes: '',
  consentProcessing: true,
  consentHealth: true,
  consentImage: true,
  consentAt: '',
  consentVersion: '',
  createdAt: '2026-01-01T10:00:00.000Z',
  updatedAt: '2026-01-01T10:00:00.000Z',
  ...overrides,
})

async function mountDetail() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/uczestnicy/:id', name: 'admin-participant', component: ParticipantDetailView }],
  })
  await router.push('/uczestnicy/u1')
  await router.isReady()
  return mount(ParticipantDetailView, {
    global: {
      plugins: [Quasar, i18n, router],
      stubs: { ParticipantEditDialog: true },
    },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  repos.participants.getById.mockResolvedValue({ ok: true, data: participant() })
  repos.pilgrimages.getById.mockResolvedValue({ ok: false, error: { message: 'brak' } })
  repos.groups.list.mockResolvedValue({ ok: true, data: [] })
})

describe('ParticipantDetailView - zgody (ADR-0101)', () => {
  it('pokazuje datę przyjęcia zgód, gdy consent_at istnieje', async () => {
    repos.participants.getById.mockResolvedValue({
      ok: true,
      data: participant({ consentAt: '2026-01-02T10:00:00.000Z' }),
    })

    const wrapper = await mountDetail()
    await flushPromises()

    const status = wrapper.get('[data-testid="participant-consent-status"]')
    expect(status.text()).toContain('Zgody przyjęte:')
    expect(status.text()).toContain('2026')
    wrapper.unmount()
  })

  it('pokazuje „Brak zgód” bez consent_at', async () => {
    const wrapper = await mountDetail()
    await flushPromises()

    expect(wrapper.get('[data-testid="participant-consent-status"]').text()).toBe('Brak zgód')
    wrapper.unmount()
  })

  it('nie pokazuje znaczników zgód per typ', async () => {
    const wrapper = await mountDetail()
    await flushPromises()

    const text = wrapper.text()
    expect(text).not.toContain('Przetwarzanie danych')
    expect(text).not.toContain('Dane o zdrowiu')
    expect(text).not.toContain('Wizerunek')
    expect(text).not.toContain('Wersja treści')
    wrapper.unmount()
  })
})
