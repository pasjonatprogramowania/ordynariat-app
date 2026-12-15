import { flushPromises, mount } from '@vue/test-utils'
import {
  ClosePopup,
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QCheckbox,
  QDialog,
  QIcon,
  QInput,
  QItem,
  QItemLabel,
  QItemSection,
  QLinearProgress,
  QList,
  QMenu,
  QSeparator,
  QSpace,
  QSpinner,
  Quasar,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { ASSISTANT_SETTINGS_KEY } from '@/features/assistant/settings'
import AssistantView from '../AssistantView.vue'

const cfMocks = vi.hoisted(() => ({ getStatus: vi.fn(), chat: vi.fn() }))
const device = vi.hoisted(() => ({
  hasWebGpu: true,
  hasF16WebGpu: true,
  deviceMemoryGb: 16,
  isMobile: false,
}))

vi.mock('@/composables/useDeviceCapabilities', async () => {
  const { ref } = await import('vue')
  const { assessModelCompatibility } = await import('@ordynariat/shared')
  return {
    useDeviceCapabilities: () => {
      const capabilities = ref({ ...device })
      return {
        capabilities,
        assess: (model: Parameters<typeof assessModelCompatibility>[0]) =>
          assessModelCompatibility(model, capabilities.value),
      }
    },
  }
})

vi.mock('@ordynariat/api-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ordynariat/api-client')>()
  return {
    ...actual,
    CloudflareAiRepository: class {
      getStatus = cfMocks.getStatus
      chat = cfMocks.chat
    },
  }
})

vi.mock('@/features/assistant/useLocalAssistantModel', async () => {
  const { ref } = await import('vue')
  return {
    useLocalAssistantModel: () => ({
      status: ref('missing'),
      phase: ref('idle'),
      phaseToolName: ref(null),
      progress: ref(0),
      error: ref(''),
      oomFallbackNotice: ref(false),
      check: vi.fn(),
      download: vi.fn(),
      remove: vi.fn(),
      release: vi.fn(),
      provider: { id: 'local', supportsStreaming: true, validateConfig() {}, chat: vi.fn() },
    }),
  }
})

vi.mock('@/features/assistant/storage', async () => {
  const real = await vi.importActual<typeof import('@/features/assistant/storage')>(
    '@/features/assistant/storage',
  )
  const kv = real.memoryKeyValue()
  return { ...real, createAssistantStorage: () => real.createAssistantStorage(kv) }
})

vi.mock('@/features/assistant/rag', () => ({ retrieveContext: async () => '' }))

vi.mock('@/stores/session', async () => {
  const { ref } = await import('vue')
  return {
    sessionClient: {},
    useSessionStore: () => ({
      isAuthenticated: true,
      user: ref({ id: 'u1', email: 'pilgrim@example.com', role: 'pielgrzym' }),
    }),
  }
})

const mountView = () =>
  mount(AssistantView, {
    global: {
      plugins: [createPinia(), Quasar, i18n],
      directives: { ClosePopup },
      components: {
        QBanner,
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QCheckbox,
        QDialog,
        QIcon,
        QInput,
        QItem,
        QItemLabel,
        QItemSection,
        QLinearProgress,
        QList,
        QMenu,
        QSeparator,
        QSpace,
        QSpinner,
      },
    },
  })

const status = (enabled: boolean) => ({
  ok: true,
  data: {
    configured: true,
    enabled,
    chatModel: '@cf/google/gemma-4-26b-a4b-it',
    sttModel: '@cf/openai/whisper-large-v3-turbo',
    ocrModel: '@cf/google/gemma-4-26b-a4b-it',
  },
})

describe('AssistantView — fallback inferencji do Cloudflare (ADR-0098)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    setActivePinia(createPinia())
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
    Object.assign(device, { hasWebGpu: true, hasF16WebGpu: true, deviceMemoryGb: 16, isMobile: false })
    cfMocks.getStatus.mockResolvedValue(status(true))
    cfMocks.chat.mockResolvedValue({
      ok: true,
      data: { text: 'Odpowiedź z chmury.', model: '@cf/google/gemma-4-26b-a4b-it' },
    })
  })

  it('lokalny model ok → zostaje lokalny, bez fallbacku do chmury', async () => {
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.find('[data-testid="assistant-cloud-fallback-banner"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="assistant-local-download"]').exists()).toBe(true)
    expect(cfMocks.chat).not.toHaveBeenCalled()
  })

  it('brak WebGPU / za mało pamięci → odpowiedź z chmury z widocznym banerem', async () => {
    localStorage.setItem(
      ASSISTANT_SETTINGS_KEY,
      JSON.stringify({
        mode: 'local',
        localModel: 'medium',
        apiKey: '',
        model: 'openrouter/auto',
        consentVersion: '',
      }),
    )
    Object.assign(device, { hasWebGpu: false, hasF16WebGpu: false, deviceMemoryGb: 4, isMobile: true })
    const wrapper = mountView()
    await flushPromises()

    const banner = wrapper.get('[data-testid="assistant-cloud-fallback-banner"]')
    expect(banner.text()).toContain('Cloudflare')
    expect(banner.text()).toContain('chmur')
    expect(wrapper.find('[data-testid="assistant-local-download"]').exists()).toBe(false)

    await wrapper.get('[data-testid="assistant-input"]').setValue('Kiedy jest obiad?')
    await wrapper.get('form').trigger('submit')
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="assistant-msg-reply"]').text()).toContain('Odpowiedź z chmury.'),
    )
    expect(cfMocks.chat).toHaveBeenCalled()
  })

  it('chmura wyłączona w ustawieniach admina → komunikat, bez wysyłki do chmury', async () => {
    localStorage.setItem(
      ASSISTANT_SETTINGS_KEY,
      JSON.stringify({
        mode: 'local',
        localModel: 'medium',
        apiKey: '',
        model: 'openrouter/auto',
        consentVersion: '',
      }),
    )
    Object.assign(device, { hasWebGpu: false, hasF16WebGpu: false, deviceMemoryGb: 4, isMobile: true })
    cfMocks.getStatus.mockResolvedValue(status(false))
    const wrapper = mountView()
    await flushPromises()

    const notice = wrapper.get('[data-testid="assistant-cloud-fallback-notice"]')
    expect(notice.text()).toContain('wyłączony')
    expect(notice.text()).toContain('administrator')
    expect(wrapper.find('[data-testid="assistant-cloud-fallback-banner"]').exists()).toBe(false)
    expect(cfMocks.chat).not.toHaveBeenCalled()
  })
})
