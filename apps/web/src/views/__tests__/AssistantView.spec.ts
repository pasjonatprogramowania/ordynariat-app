import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCard, QCardSection, QCheckbox, QInput, Quasar } from 'quasar'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ASSISTANT_CONSENT_VERSION } from '@ordynariat/shared'
import i18n from '@/i18n'
import { ASSISTANT_SETTINGS_KEY } from '@/features/assistant/settings'
import { OPENROUTER_CHAT_URL } from '@/features/assistant/provider'
import AssistantView from '../AssistantView.vue'

const historyKv = vi.hoisted(() => ({ current: null as null | { get(k: string): Promise<unknown> } }))

// Historia w IndexedDB jest testowana osobno (storage.test.ts); tu magazyn w pamięci.
vi.mock('@/features/assistant/storage', async () => {
  const real = await vi.importActual<typeof import('@/features/assistant/storage')>(
    '@/features/assistant/storage',
  )
  const kv = real.memoryKeyValue()
  historyKv.current = kv
  return { ...real, createAssistantStorage: () => real.createAssistantStorage(kv) }
})

const mountView = () =>
  mount(AssistantView, {
    global: {
      plugins: [Quasar, i18n],
      components: { QBanner, QBtn, QCard, QCardSection, QCheckbox, QInput },
    },
  })

/** Odpowiedź w formacie strumienia OpenAI (SSE), jak z OpenRoutera. */
const sse = (...chunks: string[]) =>
  new Response(
    chunks
      .map((c) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: c } }] })}\n\n`)
      .join('') + 'data: [DONE]\n\n',
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
  )

const enabled = {
  mode: 'openrouter',
  apiKey: 'sk-or-test',
  model: 'openrouter/auto',
  consentVersion: ASSISTANT_CONSENT_VERSION,
}

describe('AssistantView (ADR-0064)', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  it('bez zgody i klucza nie da się włączyć OpenRoutera; po zgodzie ustawienia zostają w urządzeniu', async () => {
    const wrapper = mountView()
    expect(wrapper.find('[data-testid="assistant-consent-warning"]').text()).toContain('OpenRouter')
    const enable = () => wrapper.get('[data-testid="assistant-enable"]')
    expect(enable().attributes('disabled')).toBeDefined()

    await wrapper.get('[data-testid="assistant-api-key"]').setValue(' sk-or-test ')
    expect(enable().attributes('disabled')).toBeDefined()
    await wrapper.get('[data-testid="assistant-consent-check"]').trigger('click')
    expect(enable().attributes('disabled')).toBeUndefined()

    await enable().trigger('click')
    await flushPromises()
    expect(JSON.parse(localStorage.getItem(ASSISTANT_SETTINGS_KEY) ?? '{}')).toEqual(enabled)
    expect(wrapper.find('[data-testid="assistant-consent"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="assistant-input"]').exists()).toBe(true)
  })

  it('wysyła pytanie do OpenRoutera i pokazuje strumieniowaną odpowiedź jako tekst', async () => {
    localStorage.setItem(ASSISTANT_SETTINGS_KEY, JSON.stringify(enabled))
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(sse('Msza o ', '<b>9:00</b>.'))
    const wrapper = mountView()
    await flushPromises()

    await wrapper.get('[data-testid="assistant-input"]').setValue('Kiedy msza?')
    await wrapper.get('form').trigger('submit')
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="assistant-msg-reply"]').text()).toContain('Msza o <b>9:00</b>.'),
    )
    expect(wrapper.get('[data-testid="assistant-msg-user"]').text()).toContain('Kiedy msza?')
    expect(wrapper.find('[data-testid="assistant-msg-reply"] b').exists()).toBe(false)

    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(OPENROUTER_CHAT_URL)
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer sk-or-test')
    const body = JSON.parse(String(init.body)) as { messages: { role: string }[] }
    expect(body.messages[0]?.role).toBe('system')
  })

  it('wyłączenie usuwa klucz i historię rozmowy, a ponowne włączenie zaczyna od zera', async () => {
    localStorage.setItem(ASSISTANT_SETTINGS_KEY, JSON.stringify(enabled))
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(sse('Odpowiedź.'))
    const wrapper = mountView()
    await flushPromises()
    await wrapper.get('[data-testid="assistant-input"]').setValue('Pytanie')
    await wrapper.get('form').trigger('submit')
    await vi.waitFor(() => expect(wrapper.find('[data-testid="assistant-msg-reply"]').exists()).toBe(true))
    await vi.waitFor(async () => expect(await historyKv.current?.get('default')).toBeTruthy())

    await wrapper.get('[data-testid="assistant-disable"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="assistant-consent"]').exists()).toBe(true)
    expect(localStorage.getItem(ASSISTANT_SETTINGS_KEY)).not.toContain('sk-or-test')
    await vi.waitFor(async () => expect(await historyKv.current?.get('default')).toBeUndefined())

    localStorage.setItem(ASSISTANT_SETTINGS_KEY, JSON.stringify(enabled))
    const again = mountView()
    await flushPromises()
    expect(again.find('[data-testid="assistant-msg-user"]').exists()).toBe(false)
  })
})
