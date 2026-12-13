import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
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
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { ASSISTANT_SETTINGS_KEY } from '@/features/assistant/settings'
import AssistantView from '../AssistantView.vue'

const cfMocks = vi.hoisted(() => ({
  getStatus: vi.fn(),
  chat: vi.fn(),
}))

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
      progress: ref(0),
      error: ref(''),
      check: vi.fn(),
      download: vi.fn(),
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

vi.mock('@/features/assistant/rag', () => ({
  retrieveContext: async () => '',
}))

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

async function chooseCloudflareFromMenu(wrapper: ReturnType<typeof mountView>): Promise<void> {
  await wrapper.get('[data-testid="assistant-provider"]').trigger('click')
  await flushPromises()
  const cfButton = [
    ...document.body.querySelectorAll<HTMLElement>('[data-testid="assistant-use-cloudflare"]'),
  ].at(-1)
  expect(cfButton).toBeDefined()
  cfButton!.click()
  await flushPromises()
}

describe('AssistantView — tryb Cloudflare Workers AI (#481, #482)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    setActivePinia(createPinia())
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
    cfMocks.getStatus.mockResolvedValue({
      ok: true,
      data: {
        configured: true,
        enabled: true,
        chatModel: '@cf/google/gemma-4-26b-a4b-it',
        sttModel: '@cf/openai/whisper-large-v3-turbo',
        ocrModel: '@cf/google/gemma-4-26b-a4b-it',
      },
    })
  })

  it('domyślnie jest tryb lokalny, a włączenie Cloudflare wymaga zgody z informacją o ZDR', async () => {
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.find('[data-testid="assistant-local-notice"]').exists()).toBe(true)
    await chooseCloudflareFromMenu(wrapper)

    const warning = wrapper.get('[data-testid="assistant-cf-consent-warning"]').text()
    expect(warning).toContain('Zero Data Retention')
    expect(warning).toContain('nie używa danych do trenowania')
    expect(warning).toContain('opuszcza urządzenie')

    const enableBtn = wrapper.get('[data-testid="assistant-cf-enable-btn"]')
    expect((enableBtn.element as HTMLButtonElement).disabled).toBe(true)

    await wrapper.get('[data-testid="assistant-cf-consent-checkbox"]').trigger('click')
    await enableBtn.trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="assistant-provider"]').text()).toContain('Cloudflare AI')
    const saved = JSON.parse(localStorage.getItem(ASSISTANT_SETTINGS_KEY) || '{}')
    expect(saved.mode).toBe('cloudflare')
  })

  it('po zgodzie wysyła pytanie przez proxy serwera i pokazuje fallback banner przy 429', async () => {
    cfMocks.chat
      .mockResolvedValueOnce({
        ok: true,
        data: {
          text: 'Apel jest o 21:00.',
          model: '@cf/google/gemma-4-26b-a4b-it',
        },
      })
      .mockResolvedValueOnce({
        ok: false,
        error: { code: 'rate_limit', message: 'Quota hit', status: 429 },
      })

    const wrapper = mountView()
    await flushPromises()
    await chooseCloudflareFromMenu(wrapper)
    await wrapper.get('[data-testid="assistant-cf-consent-checkbox"]').trigger('click')
    await wrapper.get('[data-testid="assistant-cf-enable-btn"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="assistant-input"]').setValue('O której apel?')
    await wrapper.get('form').trigger('submit')
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="assistant-msg-reply"]').text()).toContain('Apel jest o 21:00.'),
    )

    // Drugie pytanie zwraca 429 -> pokazujemy baner fallbacku z opcją powrotu do trybu lokalnego.
    await wrapper.get('[data-testid="assistant-input"]').setValue('Kolejne pytanie')
    await wrapper.get('form').trigger('submit')
    await vi.waitFor(() =>
      expect(wrapper.find('[data-testid="assistant-cf-fallback-banner"]').exists()).toBe(true),
    )

    await wrapper.get('[data-testid="assistant-fallback-local-btn"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="assistant-cf-fallback-banner"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="assistant-local-notice"]').exists()).toBe(true)
  })
})
