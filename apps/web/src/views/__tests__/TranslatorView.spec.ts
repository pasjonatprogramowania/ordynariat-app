import { flushPromises, mount } from '@vue/test-utils'
import {
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QCheckbox,
  QChip,
  QDialog,
  QExpansionItem,
  QFile,
  QIcon,
  QInput,
  QLinearProgress,
  QSelect,
  QSeparator,
  QSpinner,
  QToggle,
  Quasar,
} from 'quasar'
import type { Ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useModelDownloadsStore } from '@/stores/modelDownloads'
import type { VerifiedSegment } from '@ordynariat/shared'
import i18n from '@/i18n'
import TranslatorView from '../TranslatorView.vue'

type MockStatus =
  'idle' | 'checking' | 'downloading' | 'ready' | 'ocr' | 'translating' | 'verifying' | 'error'

interface TranslatorMockRefs {
  status: Ref<MockStatus>
  modelsReady: Ref<boolean>
  ocrCached: Ref<boolean>
  mtCached: Ref<boolean>
  downloadStage: Ref<'ocr' | 'mt' | 'verifier' | null>
  downloadFile: Ref<string>
  downloadProgress: Ref<number>
  activeStage: Ref<
    'loading-ocr' | 'ocr' | 'loading-mt' | 'translating' | 'loading-verifier' | 'verifying' | null
  >
  translateProgress: Ref<{ current: number; total: number }>
  extractedText: Ref<string>
  translatedText: Ref<string>
  pageCount: Ref<number>
  error: Ref<string>
  errorCode: Ref<'OFFLINE_NO_MODELS' | 'OCR_EMPTY' | 'OCR_UNCLEAR' | 'RUNTIME_ERROR' | null>
  ocrQuality: Ref<'good' | 'poor' | 'unreadable' | null>
  lastDownloadedAt: Ref<string | null>
  verifyEnabled: Ref<boolean>
  verifierReady: Ref<boolean>
  segments: Ref<VerifiedSegment[]>
  verifyProgress: Ref<{ current: number; total: number }>
  verifyError: Ref<string>
}

const harness = vi.hoisted(() => ({
  checkModels: vi.fn(),
  downloadModels: vi.fn(),
  clearModels: vi.fn(),
  translateFile: vi.fn(),
  translatePlainText: vi.fn(),
  resetResult: vi.fn(),
  dispose: vi.fn(),
  setVerifyEnabled: vi.fn(),
  downloadVerifier: vi.fn(),
  clearVerifier: vi.fn(),
  refs: null as unknown as TranslatorMockRefs,
}))

vi.mock('@/composables/useLocalTranslator', async () => {
  const { computed, ref } = await import('vue')
  const refs: TranslatorMockRefs = {
    status: ref<MockStatus>('idle'),
    modelsReady: ref(false),
    ocrCached: ref(false),
    mtCached: ref(false),
    downloadStage: ref<'ocr' | 'mt' | 'verifier' | null>(null),
    downloadFile: ref(''),
    downloadProgress: ref(0),
    activeStage: ref(null),
    translateProgress: ref({ current: 0, total: 0 }),
    extractedText: ref(''),
    translatedText: ref(''),
    pageCount: ref(0),
    error: ref(''),
    errorCode: ref<'OFFLINE_NO_MODELS' | 'OCR_EMPTY' | 'OCR_UNCLEAR' | 'RUNTIME_ERROR' | null>(null),
    ocrQuality: ref<'good' | 'poor' | 'unreadable' | null>(null),
    lastDownloadedAt: ref<string | null>(null),
    verifyEnabled: ref(false),
    verifierReady: ref(false),
    segments: ref<VerifiedSegment[]>([]),
    verifyProgress: ref({ current: 0, total: 0 }),
    verifyError: ref(''),
  }
  harness.refs = refs

  return {
    useLocalTranslator: () => ({
      ...refs,
      isBusy: computed(() =>
        (['checking', 'downloading', 'ocr', 'translating', 'verifying'] as MockStatus[]).includes(
          refs.status.value,
        ),
      ),
      checkModels: harness.checkModels,
      downloadModels: harness.downloadModels,
      clearModels: harness.clearModels,
      translateFile: harness.translateFile,
      translatePlainText: harness.translatePlainText,
      resetResult: harness.resetResult,
      dispose: harness.dispose,
      setVerifyEnabled: harness.setVerifyEnabled,
      downloadVerifier: harness.downloadVerifier,
      clearVerifier: harness.clearVerifier,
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
        QCheckbox,
        QChip,
        QDialog,
        QExpansionItem,
        QFile,
        QIcon,
        QInput,
        QLinearProgress,
        QSelect,
        QSeparator,
        QSpinner,
        QToggle,
      },
    },
  })

// Widoki czytają store pobierania modeli (ADR-0073).
beforeEach(() => setActivePinia(createPinia()))

describe('TranslatorView', () => {
  beforeEach(() => {
    harness.checkModels.mockClear()
    harness.downloadModels.mockClear()
    harness.clearModels.mockClear()
    harness.translateFile.mockClear()
    harness.translatePlainText.mockClear()
    harness.resetResult.mockClear()
    harness.setVerifyEnabled.mockClear()
    harness.downloadVerifier.mockClear()
    harness.clearVerifier.mockClear()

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
    refs.ocrQuality.value = null
    refs.verifyEnabled.value = false
    refs.verifierReady.value = false
    refs.segments.value = []
    refs.verifyProgress.value = { current: 0, total: 0 }
    refs.verifyError.value = ''
  })

  const findSelectByTestId = (wrapper: ReturnType<typeof mountView>, testId: string) => {
    const match = wrapper
      .findAllComponents(QSelect)
      .find((s) => s.attributes('data-testid') === testId || s.find(`[data-testid="${testId}"]`).exists())
    if (!match) {
      throw new Error(`expected QSelect with data-testid="${testId}"`)
    }
    return match
  }

  it('sprawdza cache modeli po montażu i nie pobiera modeli automatycznie', async () => {
    const wrapper = mountView()
    await flushPromises()

    expect(harness.checkModels).toHaveBeenCalledTimes(1)
    expect(harness.downloadModels).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="translator-download-btn"]').exists()).toBe(true)
  })

  it('mówi wprost: model trzeba pobrać, działa lokalnie na telefonie i może być wolny', () => {
    const models = i18n.global.t('translator.modelsHint', { size: 605 })
    const verifier = i18n.global.t('translator.verifierHint', { size: 618 })
    for (const hint of [models, verifier]) {
      expect(hint).toMatch(/pobra/i)
      expect(hint).toMatch(/lokalnie na (tym )?telefonie/i)
      expect(hint).toMatch(/woln/i)
    }
    expect(mountView().text()).toContain(models)
  })

  it('pobiera modele dopiero po kliknięciu przycisku', async () => {
    const wrapper = mountView()

    await wrapper.get('[data-testid="translator-download-btn"]').trigger('click')

    expect(harness.downloadModels).toHaveBeenCalledTimes(1)
  })

  it('wybór języka obejmuje wszystkie 80 języków z polskimi nazwami', () => {
    const source = findSelectByTestId(mountView(), 'translator-source-lang')
    const options = source.props('options') as { label: string; value: string }[]

    expect(options).toHaveLength(80)
    expect(options).toContainEqual({ label: 'Francuski', value: 'fr' })
    expect(options).toContainEqual({ label: 'Czeski', value: 'cs' })
    expect(options).toContainEqual({ label: 'Chiński', value: 'zh' })
  })

  it('wyszukiwanie zawęża listę języków w obu polach', async () => {
    const wrapper = mountView()
    const source = findSelectByTestId(wrapper, 'translator-source-lang')
    const target = findSelectByTestId(wrapper, 'translator-target-lang')

    source.vm.$emit('filter', 'czes', (apply: () => void) => apply())
    await flushPromises()
    expect(source.props('options')).toEqual([{ label: 'Czeski', value: 'cs' }])

    target.vm.$emit('filter', '', (apply: () => void) => apply())
    await flushPromises()
    expect(target.props('options')).toHaveLength(80)
  })

  it('po wyszukaniu podświetla pierwszy wynik, żeby Enter go wybrał', async () => {
    const source = findSelectByTestId(mountView(), 'translator-source-lang')
    const select = { options: [{}], setOptionIndex: vi.fn(), moveOptionSelection: vi.fn() }

    source.vm.$emit('filter', 'wło', (apply: () => void, after: (ref: typeof select) => void) => {
      apply()
      after(select)
    })

    expect(select.setOptionIndex).toHaveBeenCalledWith(-1)
    expect(select.moveOptionSelection).toHaveBeenCalledWith(1, true)
  })

  it('zamienia język źródłowy z docelowym', async () => {
    const wrapper = mountView()
    const source = findSelectByTestId(wrapper, 'translator-source-lang')
    const target = findSelectByTestId(wrapper, 'translator-target-lang')

    expect(source.props('modelValue')).toBe('fr')
    expect(target.props('modelValue')).toBe('pl')

    await wrapper.get('[data-testid="translator-swap-btn"]').trigger('click')

    expect(source.props('modelValue')).toBe('pl')
    expect(target.props('modelValue')).toBe('fr')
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

  describe('niewyraźny OCR (ADR-0061)', () => {
    it('OCR_UNCLEAR: przycisk przenosi rozpoznany tekst do pola ręcznej poprawki', async () => {
      harness.refs.modelsReady.value = true
      harness.refs.error.value = 'Tekst jest nieczytelny.'
      harness.refs.errorCode.value = 'OCR_UNCLEAR'
      harness.refs.ocrQuality.value = 'unreadable'
      harness.refs.extractedText.value = 'Lq rnfssq 1nt3rn4t'

      const wrapper = mountView()
      await wrapper.get('[data-testid="translator-ocr-edit-btn"]').trigger('click')
      await flushPromises()

      const input = wrapper.get('textarea[data-testid="translator-text-input"]')
      expect((input.element as HTMLTextAreaElement).value).toBe('Lq rnfssq 1nt3rn4t')
      await wrapper.get('[data-testid="translator-run-btn"]').trigger('click')
      expect(harness.translatePlainText).toHaveBeenCalledWith('Lq rnfssq 1nt3rn4t', 'fr', 'pl')
      // Review r1: po przeniesieniu tekstu baner znika (reset), drugi klik nie nadpisze poprawek.
      expect(harness.resetResult).toHaveBeenCalledTimes(1)
    })

    it('poor: ostrzeżenie z podpowiedzią o weryfikatorze, gdy jest wyłączony', async () => {
      harness.refs.modelsReady.value = true
      harness.refs.ocrQuality.value = 'poor'
      harness.refs.extractedText.value = 'Lq messe commence'
      harness.refs.translatedText.value = 'Msza się zaczyna'

      const wrapper = mountView()
      const warning = wrapper.get('[data-testid="translator-ocr-warning"]')
      expect(warning.text()).toContain(i18n.global.t('translator.ocrPoor'))
      expect(warning.text()).toContain(i18n.global.t('translator.ocrPoorVerifyHint'))
      expect(warning.find('[data-testid="translator-ocr-edit-btn"]').exists()).toBe(true)

      harness.refs.verifyEnabled.value = true
      await flushPromises()
      expect(wrapper.get('[data-testid="translator-ocr-warning"]').text()).not.toContain(
        i18n.global.t('translator.ocrPoorVerifyHint'),
      )
    })

    it('good: brak ostrzeżenia', () => {
      harness.refs.modelsReady.value = true
      harness.refs.ocrQuality.value = 'good'
      harness.refs.extractedText.value = 'Bonjour'

      expect(mountView().find('[data-testid="translator-ocr-warning"]').exists()).toBe(false)
    })
  })

  describe('weryfikator tłumaczeń (ADR-0061)', () => {
    it('karta weryfikatora pojawia się dopiero po pobraniu modeli tłumacza', async () => {
      const wrapper = mountView()
      expect(wrapper.find('[data-testid="translator-verifier-card"]').exists()).toBe(false)

      harness.refs.modelsReady.value = true
      await flushPromises()
      expect(wrapper.find('[data-testid="translator-verifier-card"]').exists()).toBe(true)
    })

    it('bez pobranego modelu: przełącznik nieaktywny, przycisk pobrania osobno', async () => {
      harness.refs.modelsReady.value = true
      const wrapper = mountView()

      expect(wrapper.findComponent(QToggle).props('disable')).toBe(true)
      await wrapper.get('[data-testid="translator-verifier-download-btn"]').trigger('click')
      expect(harness.downloadVerifier).toHaveBeenCalledTimes(1)
      expect(harness.downloadModels).not.toHaveBeenCalled()
    })

    it('z pobranym modelem: przełącznik zmienia ustawienie, usunięcie wymaga potwierdzenia', async () => {
      harness.refs.modelsReady.value = true
      harness.refs.verifierReady.value = true
      const wrapper = mountView()

      const toggle = wrapper.findComponent(QToggle)
      expect(toggle.props('disable')).toBe(false)
      expect(toggle.props('modelValue')).toBe(false)
      toggle.vm.$emit('update:modelValue', true)
      expect(harness.setVerifyEnabled).toHaveBeenCalledWith(true)

      await wrapper.get('[data-testid="translator-verifier-clear-btn"]').trigger('click')
      expect(harness.clearVerifier).not.toHaveBeenCalled()
      await flushPromises()
      ;(
        document.body.querySelector('[data-testid="translator-verifier-clear-confirm"]') as HTMLElement
      ).click()
      expect(harness.clearVerifier).toHaveBeenCalledTimes(1)
      wrapper.unmount()
    })

    it('postęp pobierania weryfikatora nie pokazuje się w karcie modeli tłumacza', () => {
      harness.refs.modelsReady.value = true
      harness.refs.status.value = 'downloading'
      Object.assign(useModelDownloadsStore().jobs.verifier, { state: 'downloading', progress: 30 })
      const wrapper = mountView()

      expect(wrapper.find('[data-testid="model-download-translator"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="model-download-verifier"]').text()).toContain('30%')
    })

    it('oznacza tylko wątpliwe fragmenty i pokazuje przekład obok propozycji', () => {
      harness.refs.modelsReady.value = true
      harness.refs.translatedText.value = 'Dzień dobry\n\nO 10.'
      harness.refs.segments.value = [
        { source: 'Bonjour', translation: 'Dzień dobry', status: 'ok' },
        { source: 'À 10h.', translation: 'O 10.', status: 'suspect', suggestion: 'O 10:00.' },
        { source: 'Fin.', translation: 'Kłoniec.', status: 'suspect', suggestion: null },
      ]
      const wrapper = mountView()

      const flags = wrapper.findAll('[data-testid="translator-verify-flag"]')
      expect(flags).toHaveLength(2)
      expect(flags[0]?.text()).toContain('O 10.')
      expect(flags[0]?.get('[data-testid="translator-verify-suggestion"]').text()).toContain('O 10:00.')
      expect(flags[1]?.find('[data-testid="translator-verify-suggestion"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="translator-verify-summary"]').text()).toContain('2')
      expect(wrapper.get('[data-testid="translator-output"]').text()).toContain('Dzień dobry')
    })

    it('niesprawdzone fragmenty: zamiast „brak problemów” informacja, ile nie sprawdzono', () => {
      harness.refs.modelsReady.value = true
      harness.refs.translatedText.value = 'Dzień dobry\n\nDo widzenia'
      harness.refs.segments.value = [
        { source: 'Bonjour', translation: 'Dzień dobry', status: 'unchecked' },
        { source: 'Au revoir', translation: 'Do widzenia', status: 'unchecked' },
      ]
      const summary = mountView().get('[data-testid="translator-verify-summary"]').text()

      expect(summary).not.toContain(i18n.global.t('translator.verifySummaryOk'))
      expect(summary).toContain(i18n.global.t('translator.verifyUnchecked', { count: 2, total: 2 }))
    })

    it('„brak problemów” tylko gdy każdy fragment jest ok', () => {
      harness.refs.modelsReady.value = true
      harness.refs.translatedText.value = 'Dzień dobry'
      harness.refs.segments.value = [{ source: 'Bonjour', translation: 'Dzień dobry', status: 'ok' }]

      expect(mountView().get('[data-testid="translator-verify-summary"]').text()).toContain(
        i18n.global.t('translator.verifySummaryOk'),
      )
    })

    it('w trakcie sprawdzania pokazuje postęp, a błąd jako ostrzeżenie', () => {
      harness.refs.modelsReady.value = true
      harness.refs.translatedText.value = 'Dzień dobry'
      harness.refs.status.value = 'verifying'
      harness.refs.verifyProgress.value = { current: 1, total: 3 }
      harness.refs.verifyError.value = 'Model sprawdzający niedostępny.'
      const wrapper = mountView()

      expect(wrapper.get('[data-testid="translator-verify-progress"]').text()).toContain('1')
      expect(wrapper.get('[data-testid="translator-verify-error"]').text()).toContain(
        'Model sprawdzający niedostępny.',
      )
    })

    it('pokazuje etap OCR/MT, szacowany czas i przycisk ponowienia po błędzie', async () => {
      harness.refs.modelsReady.value = true
      harness.refs.status.value = 'ocr'
      harness.refs.activeStage.value = 'loading-ocr'
      const wrapper = mountView()

      const stage = wrapper.get('[data-testid="translator-stage-status"]')
      expect(stage.text()).toContain(i18n.global.t('translator.stageLoadingOcr'))
      expect(stage.text()).toContain(i18n.global.t('translator.etaLoadingOcr'))

      harness.refs.activeStage.value = 'ocr'
      await flushPromises()
      expect(stage.text()).toContain(i18n.global.t('translator.stageOcr'))

      harness.refs.status.value = 'error'
      harness.refs.errorCode.value = 'RUNTIME_ERROR'
      harness.refs.error.value = 'Wątek tłumacza nie odpowiedział.'
      await wrapper.get('[data-testid="translator-text-input"]').setValue('Bonjour')
      await flushPromises()

      await wrapper.get('[data-testid="translator-retry-btn"]').trigger('click')
      expect(harness.translatePlainText).toHaveBeenCalledWith('Bonjour', 'fr', 'pl')

      harness.refs.errorCode.value = 'OCR_EMPTY'
      await flushPromises()
      expect(wrapper.find('[data-testid="translator-retry-btn"]').exists()).toBe(false)
    })

    it('wyświetla kartę wyboru dostawcy tłumaczenia i selektory rozmiaru OCR oraz MT', () => {
      const wrapper = mountView()
      expect(wrapper.find('[data-testid="translator-provider-card"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="translator-provider-badge"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="translator-ocr-model-select"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="translator-mt-model-select"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="translator-model-spec"]').exists()).toBe(true)
    })
  })
})
