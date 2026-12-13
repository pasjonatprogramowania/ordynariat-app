import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import {
  ClosePopup,
  Notify,
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QChip,
  QDialog,
  QIcon,
  QInput,
  QSelect,
  QSpace,
  QToggle,
  Quasar,
} from 'quasar'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { useAdminSessionStore } from '@/stores/adminSession'
import SettingsView from '@/views/SettingsView.vue'
import CloudflareAiSettingsCard from '../CloudflareAiSettingsCard.vue'

const repoMocks = vi.hoisted(() => ({
  getAdminConfig: vi.fn(),
  updateAdminConfig: vi.fn(),
}))

vi.mock('@/stores/adminSession', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/adminSession')>()
  return {
    ...actual,
    adminRepos: {
      ...actual.adminRepos,
      cloudflareAi: {
        getAdminConfig: repoMocks.getAdminConfig,
        updateAdminConfig: repoMocks.updateAdminConfig,
      },
    },
  }
})

const components = {
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QChip,
  QDialog,
  QIcon,
  QInput,
  QSelect,
  QSpace,
  QToggle,
}
const directives = { ClosePopup }

describe('CloudflareAiSettingsCard (ADR-0080, #482)', () => {
  let pinia = createPinia()

  beforeEach(() => {
    vi.clearAllMocks()
    pinia = createPinia()
    setActivePinia(pinia)
    repoMocks.getAdminConfig.mockResolvedValue({
      ok: true,
      data: {
        configured: true,
        enabled: true,
        accountId: '933951b8094a192aeba0cc314d0bcc63',
        apiTokenMasked: 'cf_****1234',
        apiTokenSource: 'db',
        chatModel: '@cf/google/gemma-4-26b-a4b-it',
        chatFallbackModel: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
        sttModel: '@cf/openai/whisper-large-v3-turbo',
        ocrModel: '@cf/google/gemma-4-26b-a4b-it',
        updatedAt: '2026-12-13',
      },
    })
    repoMocks.updateAdminConfig.mockResolvedValue({
      ok: true,
      data: {
        configured: true,
        enabled: true,
        accountId: '933951b8094a192aeba0cc314d0bcc63',
        apiTokenMasked: 'cf_****9999',
        apiTokenSource: 'db',
        chatModel: '@cf/google/gemma-4-26b-a4b-it',
        chatFallbackModel: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
        sttModel: '@cf/openai/whisper-large-v3-turbo',
        ocrModel: '@cf/google/gemma-4-26b-a4b-it',
        updatedAt: '2026-12-13',
      },
    })
  })

  it('wyświetla maskowany token i nie wstawia surowego klucza do pola wejściowego', async () => {
    const wrapper = mount(CloudflareAiSettingsCard, {
      global: { plugins: [pinia, [Quasar, { plugins: { Notify } }], i18n], components, directives },
    })
    await flushPromises()

    expect(wrapper.get('[data-testid="cloudflare-ai-token-mask"]').text()).toContain('cf_****1234')
    const tokenInput = wrapper.get('[data-testid="cloudflare-ai-token-input"]')
    expect((tokenInput.element as HTMLInputElement).value).toBe('')
  })

  it('zapisuje nowy token przez repozytorium i czyści pole po zapisie', async () => {
    const wrapper = mount(CloudflareAiSettingsCard, {
      global: { plugins: [pinia, [Quasar, { plugins: { Notify } }], i18n], components, directives },
    })
    await flushPromises()

    const tokenInput = wrapper.get('[data-testid="cloudflare-ai-token-input"]')
    await tokenInput.setValue('cf_new_token_9999')
    await wrapper.get('[data-testid="cloudflare-ai-save-btn"]').trigger('click')
    await flushPromises()

    expect(repoMocks.updateAdminConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: '933951b8094a192aeba0cc314d0bcc63',
        apiToken: 'cf_new_token_9999',
      }),
    )
    expect((tokenInput.element as HTMLInputElement).value).toBe('')
    expect(wrapper.get('[data-testid="cloudflare-ai-token-mask"]').text()).toContain('cf_****9999')
  })

  it('SettingsView pokazuje kartę Cloudflare adminowi, a ukrywa opiekunowi', async () => {
    const session = useAdminSessionStore()
    session.user = {
      id: 'u-guard',
      email: 'g@example.com',
      name: 'Opiekun',
      phone: '',
      role: 'opiekun',
      assignedPilgrimage: 'p1',
      guardianGroup: 'g1',
      isSuperadmin: false,
      consentMarketing: false,
    }
    const guardView = mount(SettingsView, {
      global: { plugins: [pinia, [Quasar, { plugins: { Notify } }], i18n], components, directives },
    })
    await flushPromises()
    expect(guardView.find('[data-testid="cloudflare-ai-admin-card"]').exists()).toBe(false)

    session.user.role = 'admin'
    const adminView = mount(SettingsView, {
      global: { plugins: [pinia, [Quasar, { plugins: { Notify } }], i18n], components, directives },
    })
    await flushPromises()
    expect(adminView.find('[data-testid="cloudflare-ai-admin-card"]').exists()).toBe(true)
  })
})
