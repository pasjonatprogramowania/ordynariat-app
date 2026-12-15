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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useModelDownloadsStore } from '@/stores/modelDownloads'
import { ASSISTANT_CONSENT_VERSION } from '@ordynariat/shared'
import i18n from '@/i18n'
import { ASSISTANT_SETTINGS_KEY } from '@/features/assistant/settings'
import { OPENROUTER_CHAT_URL } from '@/features/assistant/provider'
import AssistantView from '../AssistantView.vue'

// Model lokalny: worker zastąpiony stanem w pamięci (kompozycja ma własne testy).
const local = vi.hoisted(() => ({
  chat: vi.fn(),
  state: null as null | {
    status: { value: string }
    phase: { value: string }
    phaseToolName: { value: string | null }
    progress: { value: number }
    error: { value: string }
    check: ReturnType<typeof vi.fn>
    download: ReturnType<typeof vi.fn>
    remove: ReturnType<typeof vi.fn>
    release: ReturnType<typeof vi.fn>
  },
}))
vi.mock('@/features/assistant/useLocalAssistantModel', async () => {
  const { ref } = await import('vue')
  return {
    useLocalAssistantModel: () => {
      local.state = {
        status: ref('missing'),
        phase: ref('idle'),
        phaseToolName: ref(null),
        progress: ref(0),
        error: ref(''),
        check: vi.fn(),
        download: vi.fn(),
        remove: vi.fn(),
        release: vi.fn(),
      }
      return {
        ...local.state,
        provider: { id: 'local', supportsStreaming: true, validateConfig() {}, chat: local.chat },
      }
    },
  }
})

const historyKv = vi.hoisted(() => ({
  current: null as null | {
    get(k: string): Promise<unknown>
    set(k: string, v: unknown): Promise<void>
    clear(): Promise<void>
  },
}))

// Historia w IndexedDB jest testowana osobno (storage.test.ts); tu magazyn w pamięci.
vi.mock('@/features/assistant/storage', async () => {
  const real = await vi.importActual<typeof import('@/features/assistant/storage')>(
    '@/features/assistant/storage',
  )
  const kv = real.memoryKeyValue()
  historyKv.current = kv
  return {
    ...real,
    createAssistantStorage: () => real.createAssistantStorage(kv),
    createAssistantArchive: () => real.createAssistantArchive(kv),
  }
})

// Fragmenty dokumentów (RAG) są testowane osobno; tu zwracamy kontrolowany kontekst.
const rag = vi.hoisted(() => ({ context: '' }))
vi.mock('@/features/assistant/rag', () => ({
  retrieveContext: async () => rag.context,
}))

const mountView = () =>
  mount(AssistantView, {
    global: {
      plugins: [Quasar, i18n],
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

/** Odpowiedź w formacie strumienia OpenAI (SSE), jak z OpenRoutera. */
const sse = (...chunks: string[]) =>
  new Response(
    chunks
      .map((c) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: c } }] })}\n\n`)
      .join('') + 'data: [DONE]\n\n',
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
  )

/** Wybór z menu modelu (QMenu teleportuje listę do body). */
const chooseModel = async (wrapper: ReturnType<typeof mountView>, testId: string): Promise<void> => {
  await wrapper.get('[data-testid="assistant-provider"]').trigger('click')
  await flushPromises()
  // Ostatnie dopasowanie: menu z wcześniejszych testów zostają w body po teleportacji.
  const item = [...document.body.querySelectorAll(`[data-testid="${testId}"]`)].at(-1)
  expect(item, testId).not.toBeNull()
  ;(item as HTMLElement).click()
  await flushPromises()
}

const enabled = {
  mode: 'openrouter',
  apiKey: 'sk-or-test',
  model: 'openrouter/auto',
  consentVersion: ASSISTANT_CONSENT_VERSION,
  localModel: 'standard',
}

// Widoki czytają store pobierania modeli (ADR-0073).
beforeEach(() => setActivePinia(createPinia()))

describe('AssistantView (ADR-0064)', () => {
  beforeEach(async () => {
    localStorage.clear()
    // Magazyn historii jest wspólny dla pliku: bez czyszczenia test zostawia rozmowę następnemu.
    await historyKv.current?.clear()
  })
  afterEach(() => vi.restoreAllMocks())

  it('nowa rozmowa, dokumenty i wybór modelu są w jednym pasku nad rozmową', async () => {
    const wrapper = mountView()
    local.state!.status.value = 'ready'
    await flushPromises()
    const bar = wrapper.get('[data-testid="assistant-toolbar"]')
    for (const id of [
      'assistant-new',
      'assistant-history-open',
      'assistant-docs-open',
      'assistant-provider',
    ]) {
      expect(bar.find(`[data-testid="${id}"]`).exists(), id).toBe(true)
    }
    expect(wrapper.find('details').exists()).toBe(false)
  })

  it('przykładowe pytania są jednym wierszem tuż nad polem pytania, poza pustym stanem', async () => {
    const wrapper = mountView()
    local.state!.status.value = 'ready'
    await flushPromises()
    const row = wrapper.get('[data-testid="assistant-suggestions"]')
    expect(row.element.nextElementSibling?.tagName).toBe('FORM')
    expect(
      wrapper.get('[data-testid="assistant-empty"]').find('[data-testid="assistant-suggestion"]').exists(),
    ).toBe(false)
  })

  it('wiersz pytań przewija się strzałkami i kółkiem myszy, gdy się nie mieści', async () => {
    const wrapper = mountView()
    local.state!.status.value = 'ready'
    await flushPromises()
    const row = wrapper.get('[data-testid="assistant-suggestions-row"]')
    const el = row.element as HTMLElement
    Object.defineProperty(el, 'clientWidth', { value: 300, configurable: true })
    Object.defineProperty(el, 'scrollWidth', { value: 900, configurable: true })
    el.scrollBy = vi.fn() as unknown as HTMLElement['scrollBy']
    await row.trigger('scroll')
    expect(wrapper.find('[data-testid="assistant-suggestions-prev"]').exists()).toBe(false)

    await wrapper.get('[data-testid="assistant-suggestions-next"]').trigger('click')
    expect(el.scrollBy).toHaveBeenCalledWith(expect.objectContaining({ left: expect.any(Number) }))

    el.scrollLeft = 0
    await row.trigger('wheel', { deltaY: 120, deltaX: 0 })
    expect(el.scrollLeft).toBe(120)
    await row.trigger('scroll')
    expect(wrapper.find('[data-testid="assistant-suggestions-prev"]').exists()).toBe(true)
  })

  it('na telefonie akcje paska są w menu ☰: nowa rozmowa, historia i dokumenty', async () => {
    const wrapper = mountView()
    local.state!.status.value = 'ready'
    await flushPromises()
    await wrapper.get('[data-testid="assistant-menu"]').trigger('click')
    await flushPromises()
    const last = (id: string) =>
      [...document.body.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)].at(-1)
    expect(last('assistant-menu-new')).toBeDefined()
    last('assistant-menu-docs')!.click()
    await flushPromises()
    expect(document.body.querySelector('[data-testid="assistant-docs"]')).not.toBeNull()

    // Drugie montowanie: otwarte okno dokumentów blokuje ponowne otwarcie menu w jsdom.
    const second = mountView()
    local.state!.status.value = 'ready'
    await flushPromises()
    await second.get('[data-testid="assistant-menu"]').trigger('click')
    await flushPromises()
    last('assistant-menu-history')!.click()
    await flushPromises()
    expect(last('assistant-history')).toBeDefined()
  })

  it('menu modelu: zaznaczony model w telefonie, OpenRouter otwiera zgodę', async () => {
    const wrapper = mountView()
    local.state!.status.value = 'ready'
    await flushPromises()
    await wrapper.get('[data-testid="assistant-provider"]').trigger('click')
    await flushPromises()
    const last = (id: string) => [...document.body.querySelectorAll(`[data-testid="${id}"]`)].at(-1)
    expect(last('assistant-use-local')?.getAttribute('aria-checked')).toBe('true')
    ;(last('assistant-use-openrouter') as HTMLElement).click()
    await flushPromises()
    expect(wrapper.find('[data-testid="assistant-consent"]').exists()).toBe(true)

    // Powrót z ekranu zgody przez wybór innego modelu w telefonie zamyka zgodę.
    // Mały Qwen (#460) wymaga WebGPU z shader-f16, a happy-dom go nie ma, więc wybieramy Średni.
    await chooseModel(wrapper, 'assistant-use-local-medium')
    expect(wrapper.find('[data-testid="assistant-consent"]').exists()).toBe(false)
    expect(wrapper.findComponent({ name: 'AssistantModelMenu' }).props('current')).toBe('medium')
  })

  it('menu modelu: inny model w telefonie zapisuje wybór, zwalnia poprzedni i sprawdza pliki (ADR-0082)', async () => {
    const wrapper = mountView()
    local.state!.status.value = 'ready'
    await flushPromises()
    local.state!.check.mockClear()
    await chooseModel(wrapper, 'assistant-use-local-medium')
    expect(JSON.parse(localStorage.getItem('ordynariat:assistant:settings-v1') ?? '{}').localModel).toBe(
      'medium',
    )
    expect(local.state!.release).toHaveBeenCalled()
    expect(local.state!.check).toHaveBeenCalledTimes(1)
    expect(wrapper.findComponent({ name: 'AssistantModelMenu' }).props('current')).toBe('medium')
  })

  it('„Usuń pobrany model” usuwa pliki dopiero po potwierdzeniu', async () => {
    const wrapper = mountView()
    local.state!.status.value = 'ready'
    await flushPromises()
    await chooseModel(wrapper, 'assistant-remove-model')
    expect(local.state!.remove).not.toHaveBeenCalled()
    const dialog = [...document.body.querySelectorAll('[data-testid="assistant-remove-dialog"]')].at(-1)
    expect(dialog?.textContent).toContain('Mały+')
    const confirm = [...document.body.querySelectorAll('[data-testid="assistant-remove-confirm"]')].at(-1)
    ;(confirm as HTMLElement).click()
    await flushPromises()
    expect(local.state!.remove).toHaveBeenCalledTimes(1)
  })

  it('pusta rozmowa pokazuje przykładowe pytania dla narzędzi; dotknięcie wysyła pytanie', async () => {
    const wrapper = mountView()
    local.state!.status.value = 'ready'
    await flushPromises()
    const chips = wrapper.findAll('[data-testid="assistant-suggestion"]')
    expect(chips.length).toBe(3)
    const text = chips.map((chip) => chip.text()).join(' ')
    expect(text).toMatch(/pielgrzym/i)
    expect(text).toMatch(/internecie/i)
    await chips[0]!.trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[data-testid="assistant-msg-user"]').exists()).toBe(true))
    expect(wrapper.find('[data-testid="assistant-suggestion"]').exists()).toBe(false)
  })

  it('spinacz w polu pytania otwiera wybór dokumentu', async () => {
    const wrapper = mountView()
    local.state!.status.value = 'ready'
    await flushPromises()
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined)
    await wrapper.get('[data-testid="assistant-attach"]').trigger('click')
    expect(click).toHaveBeenCalledTimes(1)
    expect((click.mock.contexts[0] as HTMLInputElement).type).toBe('file')
  })

  it('domyślnie model lokalny: rozmiar pobrania, działanie w telefonie i pobranie na żądanie', async () => {
    const wrapper = mountView()
    await flushPromises()
    expect(local.state?.check).toHaveBeenCalledTimes(1)
    const notice = wrapper.get('[data-testid="assistant-local-notice"]').text()
    expect(notice).toContain('od ok. 570 MB do ok. 1,2 GB')
    expect(notice).toContain('sprzed 2024')
    expect(notice).toMatch(/Mały lub Mały\+/)
    expect(notice).toContain('telefon')
    expect(wrapper.find('[data-testid="assistant-consent"]').exists()).toBe(false)
    await wrapper.get('[data-testid="assistant-local-download"]').trigger('click')
    expect(local.state?.download).toHaveBeenCalledTimes(1)

    local.state!.status.value = 'downloading'
    Object.assign(useModelDownloadsStore().jobs.verifier, { state: 'downloading', progress: 40 })
    await flushPromises()
    expect(wrapper.get('[data-testid="assistant-local-progress"]').text()).toContain('40')

    local.state!.status.value = 'checking'
    await flushPromises()
    expect(wrapper.get('[data-testid="assistant-local-checking"]').text()).toContain('Sprawdzam')
  })

  it('pobrany model lokalny otwiera rozmowę bez przycisku wyłączania OpenRoutera', async () => {
    const wrapper = mountView()
    local.state!.status.value = 'ready'
    await flushPromises()
    expect(wrapper.find('[data-testid="assistant-input"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="assistant-empty"]').text()).toContain('telefon')
    expect(wrapper.get('[data-testid="assistant-provider"]').text()).toContain('Model')
    expect(wrapper.find('[data-testid="assistant-disable"]').exists()).toBe(false)
  })

  it('rozmowa z modelem w telefonie ma osobną historię i nie trafia do OpenRoutera', async () => {
    const question = { id: 'l1', role: 'user', parts: [{ type: 'text', text: 'Pytanie tylko w telefonie' }] }
    await historyKv.current!.set('local', [question])
    const wrapper = mountView()
    local.state!.status.value = 'ready'
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="assistant-msg-user"]').text()).toContain('Pytanie tylko w telefonie'),
    )
    wrapper.unmount()

    localStorage.setItem(ASSISTANT_SETTINGS_KEY, JSON.stringify(enabled))
    const remote = mountView()
    await flushPromises()
    expect(remote.find('[data-testid="assistant-input"]').exists()).toBe(true)
    expect(remote.find('[data-testid="assistant-msg-user"]').exists()).toBe(false)
  })

  it('błąd modelu w telefonie pokazuje jego komunikat, a nie prośbę o klucz API', async () => {
    local.chat.mockResolvedValueOnce({
      stream: new ReadableStream({
        start(c) {
          c.enqueue({ type: 'error', error: new Error('Model lokalny przerwał odpowiedź.') })
          c.close()
        },
      }),
      response: Promise.resolve({ finishReason: 'error' }),
    })
    const wrapper = mountView()
    local.state!.status.value = 'ready'
    await flushPromises()
    await wrapper.get('[data-testid="assistant-input"]').setValue('Pytanie')
    await wrapper.get('form').trigger('submit')
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="assistant-error"]').text()).toContain('Model lokalny przerwał'),
    )
    expect(wrapper.get('[data-testid="assistant-error"]').text()).not.toContain('klucz')
  })

  it('z ekranu zgody OpenRoutera można wrócić do modelu w telefonie', async () => {
    const wrapper = mountView()
    await chooseModel(wrapper, 'assistant-use-openrouter')
    await wrapper.get('[data-testid="assistant-consent-back"]').trigger('click')
    expect(wrapper.find('[data-testid="assistant-consent"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="assistant-local-notice"]').exists()).toBe(true)
  })

  it('model, który nie działa na urządzeniu, daje jasny komunikat i propozycję OpenRoutera', async () => {
    const wrapper = mountView()
    local.state!.status.value = 'error'
    local.state!.error.value = 'Brak sieci.'
    await flushPromises()
    expect(wrapper.get('[data-testid="assistant-local-error"]').text()).toContain('Brak sieci.')
    expect(wrapper.find('[data-testid="assistant-provider"]').exists()).toBe(true)
  })

  it('bez zgody i klucza nie da się włączyć OpenRoutera; po zgodzie ustawienia zostają w urządzeniu', async () => {
    const wrapper = mountView()
    await chooseModel(wrapper, 'assistant-use-openrouter')
    expect(wrapper.find('[data-testid="assistant-consent-warning"]').text()).toContain('OpenRouter')
    const enable = () => wrapper.get('[data-testid="assistant-enable"]')
    expect(enable().attributes('disabled')).toBeDefined()
    expect(wrapper.get('[data-testid="assistant-consent-hint"]').text()).toContain('klucz')
    expect(wrapper.get('[data-testid="assistant-api-key"]').attributes('type')).toBe('password')
    await wrapper.get('[data-testid="assistant-api-key-toggle"]').trigger('click')
    expect(wrapper.get('[data-testid="assistant-api-key"]').attributes('type')).toBe('text')

    await wrapper.get('[data-testid="assistant-api-key"]').setValue(' sk-or-test ')
    expect(enable().attributes('disabled')).toBeDefined()
    await wrapper.get('[data-testid="assistant-consent-check"]').trigger('click')
    expect(enable().attributes('disabled')).toBeUndefined()
    expect(wrapper.find('[data-testid="assistant-consent-hint"]').exists()).toBe(false)

    await enable().trigger('click')
    await flushPromises()
    expect(JSON.parse(localStorage.getItem(ASSISTANT_SETTINGS_KEY) ?? '{}')).toEqual(enabled)
    // Jeden duży model w pamięci: przejście na OpenRoutera zwalnia model w telefonie (ADR-0064 pkt 2).
    expect(local.state!.release).toHaveBeenCalled()
    expect(wrapper.find('[data-testid="assistant-consent"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="assistant-input"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="assistant-provider"]').text()).toContain('OpenRouter')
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

  it('nowa rozmowa trafia do historii bez pytania; z historii można ją przywrócić i usunąć', async () => {
    await historyKv.current!.set('local', [
      { id: 'n1', role: 'user', parts: [{ type: 'text', text: 'Stare pytanie' }] },
    ])
    const wrapper = mountView()
    local.state!.status.value = 'ready'
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="assistant-msg-user"]').text()).toContain('Stare pytanie'),
    )
    const last = (id: string) =>
      [...document.body.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)].at(-1)

    await wrapper.get('[data-testid="assistant-new"]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[data-testid="assistant-empty"]').exists()).toBe(true))
    expect(wrapper.find('[data-testid="assistant-msg-user"]').exists()).toBe(false)

    await wrapper.get('[data-testid="assistant-history-open"]').trigger('click')
    await flushPromises()
    const item = last('assistant-history-item')
    expect(item?.textContent).toContain('Stare pytanie')
    item!.click()
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="assistant-msg-user"]').text()).toContain('Stare pytanie'),
    )
    expect(await historyKv.current!.get('archive:local')).toEqual([])

    await wrapper.get('[data-testid="assistant-new"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="assistant-history-open"]').trigger('click')
    await flushPromises()
    last('assistant-history-delete')!.click()
    await flushPromises()
    last('assistant-history-delete-confirm')!.click()
    await vi.waitFor(async () => expect(await historyKv.current!.get('archive:local')).toEqual([]))
    await vi.waitFor(() => expect(last('assistant-history-empty')).toBeDefined())
  })

  it('odpowiedź renderuje Markdown, a blok kodu ma działające kopiowanie', async () => {
    localStorage.setItem(ASSISTANT_SETTINGS_KEY, JSON.stringify(enabled))
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(sse('**Ważne**\n\n```\nconst x = 1\n```\n\nKoniec.'))
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const wrapper = mountView()
    await flushPromises()

    await wrapper.get('[data-testid="assistant-input"]').setValue('Pokaż kod')
    await wrapper.get('form').trigger('submit')
    const reply = () => wrapper.get('[data-testid="assistant-msg-reply"]')
    await vi.waitFor(() => expect(reply().text()).toContain('Koniec.'))
    expect(reply().find('strong').text()).toBe('Ważne')

    await reply().get('[data-assistant-copy]').trigger('click')
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('const x = 1'))
    await vi.waitFor(() => expect(reply().text()).toContain('Skopiowano kod'))
  })

  it('wyłączenie usuwa klucz, rozmowę i jej archiwum, a ponowne włączenie zaczyna od zera', async () => {
    localStorage.setItem(ASSISTANT_SETTINGS_KEY, JSON.stringify(enabled))
    await historyKv.current!.set('archive:default', [
      { id: 'a1', title: 'Stare', updatedAt: 1, messages: [] },
    ])
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(sse('Odpowiedź.'))
    const wrapper = mountView()
    await flushPromises()
    await wrapper.get('[data-testid="assistant-input"]').setValue('Pytanie')
    await wrapper.get('form').trigger('submit')
    await vi.waitFor(() => expect(wrapper.find('[data-testid="assistant-msg-reply"]').exists()).toBe(true))
    await vi.waitFor(async () => expect(await historyKv.current?.get('default')).toBeTruthy())

    await chooseModel(wrapper, 'assistant-use-local')
    const confirm = document.body.querySelector('[data-testid="assistant-confirm"]')
    expect(confirm).not.toBeNull()
    ;(confirm as HTMLElement).click()
    await flushPromises()
    expect(wrapper.find('[data-testid="assistant-local-notice"]').exists()).toBe(true)
    expect(localStorage.getItem(ASSISTANT_SETTINGS_KEY)).not.toContain('sk-or-test')
    await vi.waitFor(async () => expect(await historyKv.current?.get('default')).toBeUndefined())
    await vi.waitFor(async () => expect(await historyKv.current?.get('archive:default')).toBeUndefined())

    localStorage.setItem(ASSISTANT_SETTINGS_KEY, JSON.stringify(enabled))
    const again = mountView()
    await flushPromises()
    expect(again.find('[data-testid="assistant-msg-user"]').exists()).toBe(false)
  })

  it('po błędzie sieci przycisk „Ponów" wysyła pytanie ponownie i pokazuje odpowiedź', async () => {
    localStorage.setItem(ASSISTANT_SETTINGS_KEY, JSON.stringify(enabled))
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('nie dziś', { status: 500 }))
      .mockResolvedValueOnce(sse('Udało się.'))
    const wrapper = mountView()
    await flushPromises()
    await wrapper.get('[data-testid="assistant-input"]').setValue('Kiedy msza?')
    await wrapper.get('form').trigger('submit')
    await vi.waitFor(() => expect(wrapper.find('[data-testid="assistant-error"]').exists()).toBe(true))

    await wrapper.get('[data-testid="assistant-retry"]').trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="assistant-msg-reply"]').text()).toContain('Udało się.'),
    )
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    // Historia bez duplikatu: jedno pytanie w widoku i jedno w drugim żądaniu.
    expect(wrapper.findAll('[data-testid="assistant-msg-user"]')).toHaveLength(1)
    const [, retryInit] = fetchSpy.mock.calls[1] as [string, RequestInit]
    const sent = (JSON.parse(String(retryInit.body)) as { messages: { role: string }[] }).messages
    expect(sent.filter((m) => m.role === 'user')).toHaveLength(1)
  })

  it('„Nowa rozmowa" po błędzie usuwa baner i nie pokazuje „Wygeneruj ponownie"', async () => {
    localStorage.setItem(ASSISTANT_SETTINGS_KEY, JSON.stringify(enabled))
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('nie dziś', { status: 500 }))
    const wrapper = mountView()
    await flushPromises()
    await wrapper.get('[data-testid="assistant-input"]').setValue('Kiedy msza?')
    await wrapper.get('form').trigger('submit')
    await vi.waitFor(() => expect(wrapper.find('[data-testid="assistant-error"]').exists()).toBe(true))
    expect(wrapper.find('[data-testid="assistant-regenerate"]').exists()).toBe(false)

    await wrapper.get('[data-testid="assistant-new"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="assistant-error"]').exists()).toBe(false)
  })

  it('po błędzie „Ponów" nie kasuje szkicu pisanego w polu', async () => {
    localStorage.setItem(ASSISTANT_SETTINGS_KEY, JSON.stringify(enabled))
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('nie dziś', { status: 500 }))
      .mockResolvedValueOnce(sse('OK.'))
    const wrapper = mountView()
    await flushPromises()
    await wrapper.get('[data-testid="assistant-input"]').setValue('Pierwsze')
    await wrapper.get('form').trigger('submit')
    await vi.waitFor(() => expect(wrapper.find('[data-testid="assistant-error"]').exists()).toBe(true))

    await wrapper.get('[data-testid="assistant-input"]').setValue('Szkic kolejnego pytania')
    await wrapper.get('[data-testid="assistant-retry"]').trigger('click')
    expect((wrapper.get('[data-testid="assistant-input"]').element as HTMLTextAreaElement).value).toBe(
      'Szkic kolejnego pytania',
    )
    await vi.waitFor(() => expect(wrapper.get('[data-testid="assistant-msg-reply"]').text()).toContain('OK.'))
  })

  it('przed wysłaniem dokłada fragmenty dokumentów do promptu systemowego', async () => {
    localStorage.setItem(ASSISTANT_SETTINGS_KEY, JSON.stringify(enabled))
    rag.context =
      'Fragmenty z dokumentów użytkownika (podaj nazwę dokumentu):\n\n[1] (plan.pdf)\nMsza o 9:00.'
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(sse('Odpowiedź.'))
    const wrapper = mountView()
    await flushPromises()

    await wrapper.get('[data-testid="assistant-input"]').setValue('Kiedy msza?')
    await wrapper.get('form').trigger('submit')
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="assistant-msg-reply"]').text()).toContain('Odpowiedź.'),
    )

    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit]
    const body = JSON.parse(String(init.body)) as { messages: { role: string; content: string }[] }
    expect(body.messages[0]?.role).toBe('system')
    expect(body.messages[0]?.content).toContain('plan.pdf')
    expect(body.messages[0]?.content).toContain('Msza o 9:00.')
  })

  it('lista rozmowy jest regionem dostępnym z klawiatury i ma nazwę', async () => {
    localStorage.setItem(ASSISTANT_SETTINGS_KEY, JSON.stringify(enabled))
    const wrapper = mountView()
    await flushPromises()
    const list = wrapper.get('.assistant-chat__scroll')
    expect(list.attributes('role')).toBe('region')
    expect(list.attributes('tabindex')).toBe('0')
    expect(list.attributes('aria-label')).toBeTruthy()
  })

  it('przewinięcie w górę pokazuje „Przewiń na dół"', async () => {
    localStorage.setItem(ASSISTANT_SETTINGS_KEY, JSON.stringify(enabled))
    const wrapper = mountView()
    await flushPromises()
    const list = wrapper.get('.assistant-chat__scroll').element as HTMLElement
    Object.defineProperty(list, 'scrollHeight', { value: 1000, configurable: true })
    Object.defineProperty(list, 'clientHeight', { value: 200, configurable: true })
    // vue-llm ignoruje zdarzenia `scroll` w trakcie własnego przewinięcia do dołu (dwie klatki po montażu).
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    list.scrollTop = 0
    list.dispatchEvent(new Event('scroll'))
    await flushPromises()
    expect(wrapper.find('[data-testid="assistant-scroll-bottom"]').exists()).toBe(true)
    await wrapper.get('[data-testid="assistant-scroll-bottom"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="assistant-scroll-bottom"]').exists()).toBe(false)
  })

  it('„Wygeneruj ponownie" zastępuje ostatnią odpowiedź, a nie dokleja nowej', async () => {
    localStorage.setItem(ASSISTANT_SETTINGS_KEY, JSON.stringify(enabled))
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(sse('Pierwsza.')).mockResolvedValueOnce(sse('Druga.'))
    const wrapper = mountView()
    await flushPromises()
    await wrapper.get('[data-testid="assistant-input"]').setValue('Pytanie')
    await wrapper.get('form').trigger('submit')
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="assistant-msg-reply"]').text()).toContain('Pierwsza.'),
    )

    await wrapper.get('[data-testid="assistant-regenerate"]').trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="assistant-msg-reply"]').text()).toContain('Druga.'),
    )
    expect(wrapper.findAll('[data-testid="assistant-msg-reply"]')).toHaveLength(1)
    expect(wrapper.findAll('[data-testid="assistant-msg-user"]')).toHaveLength(1)
  })

  it('Enter wysyła pytanie, Shift+Enter dodaje nową linię i nie wysyła', async () => {
    localStorage.setItem(ASSISTANT_SETTINGS_KEY, JSON.stringify(enabled))
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(sse('OK.'))
    const wrapper = mountView()
    await flushPromises()
    const input = wrapper.get('[data-testid="assistant-input"]')
    await input.setValue('Pierwsza linia')
    await input.trigger('keydown', { key: 'Enter', shiftKey: true })
    expect(fetchSpy).not.toHaveBeenCalled()

    await input.trigger('keydown', { key: 'Enter' })
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
  })

  it('pokazuje widoczny status pracy modelu, szacowany czas i licznik sekund', async () => {
    local.state!.status.value = 'ready'
    local.chat.mockImplementation(
      () =>
        new Promise(() => {
          // Celowo wisi w toku, aby sprawdzić widoczny stan ładowania/myślenia.
        }),
    )
    const wrapper = mountView()
    local.state!.status.value = 'ready'
    await flushPromises()

    await wrapper.get('[data-testid="assistant-input"]').setValue('Kiedy jest Msza?')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    local.state!.phase.value = 'thinking'
    await flushPromises()
    const statusBox = wrapper.get('[data-testid="assistant-status"]')
    expect(statusBox.text()).toContain(i18n.global.t('assistant.phaseThinking'))
    expect(statusBox.text()).toContain(i18n.global.t('assistant.elapsed', { seconds: 0 }))

    local.state!.phase.value = 'tool-call'
    local.state!.phaseToolName.value = 'web_search'
    await flushPromises()
    expect(statusBox.text()).toContain(i18n.global.t('assistant.phaseToolWeb'))
    expect(statusBox.text()).toContain(i18n.global.t('assistant.etaTool'))
  })

  it('wybór modelu Duży pokazuje ostrzeżenie o pamięci/backendzie i dane licencji bez usuwania małych', async () => {
    const wrapper = mountView()
    await flushPromises()
    await chooseModel(wrapper, 'assistant-use-local-large')
    await flushPromises()
    expect(wrapper.find('[data-testid="assistant-use-local-small"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="assistant-local-spec"]').text()).toContain('Apache-2.0')
    expect(wrapper.get('[data-testid="assistant-model-warning"]').text()).toContain('6,2 GB RAM')
    expect(local.state!.release).toHaveBeenCalled()
    expect(local.state!.check).toHaveBeenCalled()
  })
})
