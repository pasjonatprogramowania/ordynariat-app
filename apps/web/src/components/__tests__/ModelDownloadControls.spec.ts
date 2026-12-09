import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TranslatorWorkerRequest, TranslatorWorkerResponse } from '@ordynariat/shared'
import pl from '@/locales/pl.json'
import { useModelDownloadsStore } from '@/stores/modelDownloads'
import ModelDownloadControls from '../ModelDownloadControls.vue'

const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl } })

describe('ModelDownloadControls (ADR-0074)', () => {
  let sent: TranslatorWorkerRequest[]
  let reply: (msg: TranslatorWorkerResponse) => void

  beforeEach(() => {
    setActivePinia(createPinia())
    sent = []
    const worker = {
      onmessage: null as ((event: MessageEvent<TranslatorWorkerResponse>) => void) | null,
      onerror: null,
      postMessage: (msg: TranslatorWorkerRequest) => void sent.push(msg),
      terminate: vi.fn(),
    }
    reply = (msg) => worker.onmessage?.(new MessageEvent('message', { data: msg }))
    useModelDownloadsStore().setWorkerFactory(() => worker)
    document.body.innerHTML = ''
  })

  const mountControls = () =>
    mount(ModelDownloadControls, {
      props: { kind: 'live', stageLabel: 'Pobieranie mowy' },
      global: { plugins: [Quasar, i18n] },
      attachTo: document.body,
    })

  it('bez pobierania nic nie pokazuje', () => {
    expect(mountControls().find('[data-testid="model-download-live"]').exists()).toBe(false)
  })

  it('Zatrzymaj, potem Wznów: pauza z zachowanym postępem i ponowne żądanie', async () => {
    const store = useModelDownloadsStore()
    store.start('live')
    reply({ type: 'download-progress', stage: 'stt', file: 'w.onnx', fileProgress: 5, overallProgress: 35 })
    const wrapper = mountControls()
    await flushPromises()
    expect(wrapper.text()).toContain('Pobieranie mowy · w.onnx · 35%')

    await wrapper.get('[data-testid="model-download-pause"]').trigger('click')
    expect(sent.at(-1)).toEqual({ type: 'download-abort' })
    reply({ type: 'download-aborted' })
    await flushPromises()
    expect(wrapper.text()).toContain('zatrzymane · 35%')

    await wrapper.get('[data-testid="model-download-resume"]').trigger('click')
    expect(sent.at(-1)).toEqual({ type: 'download-live-models' })
  })

  it('Przerwij wymaga potwierdzenia, dopiero wtedy usuwa pliki', async () => {
    const store = useModelDownloadsStore()
    store.start('live')
    store.pause()
    reply({ type: 'download-aborted' })
    const wrapper = mountControls()
    await flushPromises()

    await wrapper.get('[data-testid="model-download-cancel"]').trigger('click')
    await flushPromises()
    expect(sent.at(-1)).toEqual({ type: 'download-abort' })
    const confirm = document.body.querySelector<HTMLElement>('[data-testid="model-download-cancel-confirm"]')
    expect(confirm).not.toBeNull()
    confirm!.click()
    await flushPromises()
    expect(sent.at(-1)).toEqual({ type: 'download-discard', kind: 'live' })
    reply({ type: 'download-discarded', kind: 'live' })
    await flushPromises()
    expect(wrapper.find('[data-testid="model-download-live"]').exists()).toBe(false)
  })

  it('brak sieci: jasny komunikat i przycisk Wznów zamiast pustego stanu', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    useModelDownloadsStore().start('live')
    reply({ type: 'live-error', code: 'RUNTIME_ERROR', message: 'Failed to fetch' })
    const wrapper = mountControls()
    await flushPromises()
    expect(wrapper.text()).toContain('Brak internetu')
    expect(wrapper.find('[data-testid="model-download-resume"]').exists()).toBe(true)
    vi.restoreAllMocks()
  })
})
