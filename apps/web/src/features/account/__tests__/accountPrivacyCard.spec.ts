import { flushPromises, mount } from '@vue/test-utils'
import {
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QDialog,
  QInput,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
  Quasar,
} from 'quasar'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import type { Participant } from '@ordynariat/shared'
import AccountPrivacyCard from '../components/AccountPrivacyCard.vue'

const harness = vi.hoisted(() => {
  const post = vi.fn()
  return {
    gdpr: { exportMyData: vi.fn() },
    client: { post },
    session: { loadRepos: vi.fn(), client: { post } },
  }
})

vi.mock('@/stores/session', () => ({
  useSessionStore: () => harness.session,
}))

vi.mock('@/app/notifyLater', () => ({ notifyLater: vi.fn() }))

const participant = (overrides: Partial<Participant> = {}): Participant => ({
  id: 'part-1',
  pilgrimage: 'pil-1',
  firstName: 'Jan',
  lastName: 'Przykładowy',
  email: 'jan@example.com',
  phone: '600100200',
  status: 'confirmed',
  consentProcessing: true,
  consentHealth: false,
  consentImage: true,
  consentVersion: '2026-10-11-v1',
  consentAt: '2026-10-12T09:00:00.000Z',
  ...overrides,
})

const mountCard = (overrides: Partial<InstanceType<typeof AccountPrivacyCard>['$props']> = {}) =>
  mount(AccountPrivacyCard, {
    props: {
      participant: participant(),
      email: 'jan@example.com',
      marketing: true,
      ...overrides,
    },
    global: {
      plugins: [Quasar, i18n],
      components: {
        QBanner,
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QDialog,
        QInput,
        QItem,
        QItemLabel,
        QItemSection,
        QList,
      },
    },
  })

describe('AccountPrivacyCard (PR-09)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    harness.session.loadRepos.mockResolvedValue({ gdpr: harness.gdpr })
    harness.gdpr.exportMyData.mockResolvedValue({
      ok: true,
      data: {
        blob: new Blob(['{}'], { type: 'application/json' }),
        filename: 'ordynariat-moje-dane-2026-11-06.json',
        recordCount: 7,
        data: {},
      },
    })
    harness.client.post.mockResolvedValue({ withdrawn: true, suggestAccountDeletion: false })
  })

  it('pokazuje zgody z wersją i datą oraz stanem wycofania', () => {
    const wrapper = mountCard()

    expect(wrapper.get('[data-testid="consent-row-processing"]').text()).toContain('Wyrażona')
    expect(wrapper.get('[data-testid="consent-row-processing"]').text()).toContain('2026-10-11-v1')
    expect(wrapper.get('[data-testid="consent-row-health"]').text()).toContain('Nie wyrażona')
    expect(wrapper.find('[data-testid="consent-withdraw-health"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="consent-row-marketing"]').text()).toContain('Wyrażona')
  })

  it('eksportuje dane tylko po potwierdzeniu wyniku i pobiera plik', async () => {
    const createObjectURL = vi.fn(() => 'blob:test')
    const revokeObjectURL = vi.fn()
    Object.assign(URL, { createObjectURL, revokeObjectURL })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)

    const wrapper = mountCard()
    await wrapper.get('[data-testid="account-export"]').trigger('click')
    await flushPromises()

    expect(harness.gdpr.exportMyData).toHaveBeenCalledTimes(1)
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    expect(click).toHaveBeenCalledTimes(1)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test')
  })

  it('błąd eksportu nie pobiera pliku', async () => {
    const createObjectURL = vi.fn()
    Object.assign(URL, { createObjectURL })
    harness.gdpr.exportMyData.mockResolvedValue({
      ok: false,
      error: { kind: 'server', message: 'Błąd', retryable: true },
    })

    const wrapper = mountCard()
    await wrapper.get('[data-testid="account-export"]').trigger('click')
    await flushPromises()

    expect(createObjectURL).not.toHaveBeenCalled()
  })

  it('wycofanie zgody wymaga potwierdzenia i woła API', async () => {
    const wrapper = mountCard()

    await wrapper.get('[data-testid="consent-withdraw-processing"]').trigger('click')
    expect(harness.client.post).not.toHaveBeenCalled()

    const confirm = document.body.querySelector(
      '[data-testid="consent-withdraw-confirm"]',
    ) as HTMLElement | null
    expect(confirm).not.toBeNull()
    confirm?.click()
    await flushPromises()

    expect(harness.client.post).toHaveBeenCalledWith('/api/ordynariat/consent/withdraw', {
      kind: 'processing',
      participantId: 'part-1',
    })
    expect(wrapper.emitted('changed')).toHaveLength(1)
  })

  it('otwiera dwuetapowy dialog usunięcia konta', async () => {
    const wrapper = mountCard()

    await wrapper.get('[data-testid="account-delete-start"]').trigger('click')

    expect(document.body.querySelector('[data-testid="delete-confirm-input"]')).not.toBeNull()
  })
})
