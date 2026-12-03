import { flushPromises, mount } from '@vue/test-utils'
import {
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QChip,
  QDialog,
  QExpansionItem,
  QFile,
  QIcon,
  QInput,
  QLinearProgress,
  QSelect,
  QSeparator,
  Quasar,
} from 'quasar'
import type { Ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import TranslatorView from '../TranslatorView.vue'

type MockStatus = 'idle' | 'checking' | 'downloading' | 'ready' | 'ocr' | 'translating' | 'error'

interface TranslatorMockRefs {
  status: Ref<MockStatus>
  modelsReady: Ref<boolean>
  ocrCached: Ref<boolean>
  mtCached: Ref<boolean>
  downloadStage: Ref<'ocr' | 'mt' | null>
  downloadFile: Ref<string>
  downloadProgress: Ref<number>
  translateProgress: Ref<{ current: number; total: number }>
  extractedText: Ref<string>
  translatedText: Ref<string>
  pageCount: Ref<number>
  error: Ref<string>
  errorCode: Ref<'OFFLINE_NO_MODELS' | 'OCR_EMPTY' | 'RUNTIME_ERROR' | null>
  lastDownloadedAt: Ref<string | null>
}

const harness = vi.hoisted(() => ({
  checkModels: vi.fn(),
  downloadModels: vi.fn(),
  clearModels: vi.fn(),
  translateFile: vi.fn(),
  translatePlainText: vi.fn(),
  resetResult: vi.fn(),
  dispose: vi.fn(),
  refs: null as unknown as TranslatorMockRefs,
}))

vi.mock('@/composables/useLocalTranslator', async () => {
  const { computed, ref } = await import('vue')
  const refs: TranslatorMockRefs = {
    status: ref<MockStatus>('idle'),
    modelsReady: ref(false),
    ocrCached: ref(false),
    mtCached: ref(false),
    downloadStage: ref<'ocr' | 'mt' | null>(null),
    downloadFile: ref(''),
    downloadProgress: ref(0),
    translateProgress: ref({ current: 0, total: 0 }),
    extractedText: ref(''),
    translatedText: ref(''),
    pageCount: ref(0),
    error: ref(''),
    errorCode: ref<'OFFLINE_NO_MODELS' | 'OCR_EMPTY' | 'RUNTIME_ERROR' | null>(null),
    lastDownloadedAt: ref<string | null>(null),
  }
  harness.refs = refs

  return {
    useLocalTranslator: () => ({
      ...refs,
      isBusy: computed(() =>
        (['checking', 'downloading', 'ocr', 'translating'] as MockStatus[]).includes(refs.status.value),
      ),
      checkModels: harness.checkModels,
      downloadModels: harness.downloadModels,
      clearModels: harness.clearModels,
      translateFile: harness.translateFile,
      translatePlainText: harness.translatePlainText,
      resetResult: harness.resetResult,
      dispose: harness.dispose,
    }),
  }
})

const mountView = () =>
  mount(TranslatorView, {
    global: {
      plugins: [Quasar, i18n],
      components: {
        QBanner,
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QChip,
        QDialog,
        QExpansionItem,
        QFile,
        QIcon,
        QInput,
        QLinearProgress,
        QSelect,
        QSeparator,
      },
    },
  })

describe('TranslatorView', () => {
  beforeEach(() => {
    harness.checkModels.mockClear()
    harness.downloadModels.mockClear()
    harness.clearModels.mockClear()
    harness.translateFile.mockClear()
    harness.translatePlainText.mockClear()

    const refs = harness.refs
    refs.status.value = 'idle'
    refs.modelsReady.value = false
    refs.downloadStage.value = null
    refs.downloadFile.value = ''
    refs.downloadProgress.value = 0
    refs.translateProgress.value = { current: 0, total: 0 }
    refs.extractedText.value = ''
    refs.translatedText.value = ''
    refs.error.value = ''
    refs.errorCode.value = null
  })

  it('sprawdza cache modeli po montażu i nie pobiera modeli automatycznie', async () => {
    const wrapper = mountView()
    await flushPromises()

    expect(harness.checkModels).toHaveBeenCalledTimes(1)
    expect(harness.downloadModels).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="translator-download-btn"]').exists()).toBe(true)
  })

  it('pobiera modele dopiero po kliknięciu przycisku', async () => {
    const wrapper = mountView()

    await wrapper.get('[data-testid="translator-download-btn"]').trigger('click')

    expect(harness.downloadModels).toHaveBeenCalledTimes(1)
  })

  it('zamienia język źródłowy z docelowym', async () => {
    const wrapper = mountView()
    const selects = wrapper.findAllComponents(QSelect)

    expect(selects[0]?.props('modelValue')).toBe('fr')
    expect(selects[1]?.props('modelValue')).toBe('pl')

    await wrapper.get('[data-testid="translator-swap-btn"]').trigger('click')

    expect(selects[0]?.props('modelValue')).toBe('pl')
    expect(selects[1]?.props('modelValue')).toBe('fr')
  })

  it('tłumaczy wklejony tekst z francuskiego na polski', async () => {
    harness.refs.modelsReady.value = true
    const wrapper = mountView()

    await wrapper.get('textarea[data-testid="translator-text-input"]').setValue('Bonjour le monde')
    await wrapper.get('[data-testid="translator-run-btn"]').trigger('click')

    expect(harness.translatePlainText).toHaveBeenCalledWith('Bonjour le monde', 'fr', 'pl')
    expect(harness.translateFile).not.toHaveBeenCalled()
  })

  it('pokazuje tłumaczenie i tekst OCR w karcie wyników', async () => {
    harness.refs.modelsReady.value = true
    harness.refs.translatedText.value = 'Witaj, świecie'
    harness.refs.extractedText.value = 'Bonjour le monde'

    const wrapper = mountView()

    expect(wrapper.find('[data-testid="translator-results-card"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="translator-output"]').text()).toBe('Witaj, świecie')
    expect(wrapper.get('[data-testid="translator-ocr-output"]').text()).toBe('Bonjour le monde')
  })

  it('pokazuje baner błędu', async () => {
    harness.refs.error.value = 'Brak modeli offline.'

    const wrapper = mountView()

    expect(wrapper.get('[data-testid="translator-error"]').text()).toContain('Brak modeli offline.')
  })
})
