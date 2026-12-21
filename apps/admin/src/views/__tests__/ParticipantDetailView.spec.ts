/**
 * ParticipantDetailView: karta uczestnika w jednej kolumnie (#650).
 *
 * Karty zgód, wniosku o usunięcie i metadanych rekordu usunięto z widoku;
 * zostają dane kontaktowe i opcjonalne dane o zdrowiu.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { formatPhonePl } from '@ordynariat/shared'
import i18n from '@/i18n'
import ParticipantDetailView from '../ParticipantDetailView.vue'

const { repos, contextState } = vi.hoisted(() => ({
  repos: {
    participants: { getById: vi.fn() },
    pilgrimages: { getById: vi.fn() },
    groups: { list: vi.fn() },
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

describe('ParticipantDetailView - karta uczestnika (#650)', () => {
  it('pokazuje dane kontaktowe uczestnika', async () => {
    const wrapper = await mountDetail()
    await flushPromises()

    expect(wrapper.get('[data-testid="admin-participant-email"]').text()).toBe('jan@example.com')
    expect(wrapper.get('[data-testid="admin-participant-status"]').text()).toBe(
      i18n.global.t('participants.statusLabel.confirmed'),
    )
    const text = wrapper.text()
    expect(text).toContain('Jan Testowy')
    expect(text).toContain(formatPhonePl('500100100'))
    wrapper.unmount()
  })

  it('nie pokazuje kart zgód, wniosku o usunięcie ani metadanych rekordu', async () => {
    const wrapper = await mountDetail()
    await flushPromises()

    expect(wrapper.find('[data-testid="admin-participant-consents"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="admin-participant-request-deletion"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Metadane rekordu')
    wrapper.unmount()
  })
})
