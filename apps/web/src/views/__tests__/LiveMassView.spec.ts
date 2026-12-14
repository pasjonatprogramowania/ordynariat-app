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
  QLinearProgress,
  QSelect,
  QSpace,
  QSpinner,
  QToggle,
  Quasar,
} from 'quasar'
import type { Ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import i18n from '@/i18n'
import LiveMassView from '../LiveMassView.vue'

type LiveStatus = 'idle' | 'checking' | 'downloading' | 'loading' | 'listening' | 'paused' | 'error'

interface Subtitle {
  id: number
  sourceText: string
  translatedText: string
}

interface LiveMockRefs {
  status: Ref<LiveStatus>
  activeStage: Ref<'loading-stt' | 'loading-mt' | 'transcribing' | 'translating' | null>
  error: Ref<string>
  subtitles: Ref<Subtitle[]>
}

const harness = vi.hoisted(() => ({
  refs: null as unknown as LiveMockRefs,
  checkModels: vi.fn(),
  downloadModels: vi.fn(),
  start: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  stop: vi.fn(),
  scrollToLatest: vi.fn(),
}))

vi.mock('@/composables/useLiveTranslation', async () => {
  const { computed, ref } = await import('vue')
  const refs: LiveMockRefs = {
    status: ref<LiveStatus>('idle'),
    activeStage: ref(null),
    error: ref(''),
    subtitles: ref<Subtitle[]>([]),
  }
  harness.refs = refs

  const isSessionActive = computed(() => refs.status.value === 'listening' || refs.status.value === 'paused')
  const isBusy = computed(() => ['checking', 'downloading', 'loading'].includes(refs.status.value))

  return {
    useLiveTranslation: () => ({
      status: refs.status,
      activeStage: refs.activeStage,
      subtitles: refs.subtitles,
      isSessionActive,
      isBusy,
      modelsReady: ref(true),
      downloadStage: ref(null),
      downloadFile: ref(''),
      downloadProgress: ref(0),
      error: refs.error,
      sourceLang: ref('fr'),
      fontScale: ref(1),
      showOriginal: ref(false),
      autoScroll: ref(true),
      latencyMs: ref(0),
      droppedCount: ref(0),
      wakeLockActive: ref(false),
      checkModels: harness.checkModels,
      downloadModels: harness.downloadModels,
      clearModels: vi.fn(),
      start: harness.start,
      pause: harness.pause,
      resume: harness.resume,
      stop: harness.stop,
      setFontScale: vi.fn(),
      toggleOriginal: vi.fn(),
      scrollToLatest: harness.scrollToLatest,
      handleScroll: vi.fn(),
    }),
  }
})

const oneSubtitle: Subtitle[] = [{ id: 1, sourceText: 'Ego sum.', translatedText: 'Jestem.' }]

function mountView() {
  return mount(LiveMassView, {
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
        QLinearProgress,
        QSelect,
        QSpace,
        QSpinner,
        QToggle,
      },
    },
  })
}

// Widoki czytają store pobierania modeli (ADR-0073).
beforeEach(() => setActivePinia(createPinia()))

describe('LiveMassView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    harness.refs.status.value = 'idle'
    harness.refs.subtitles.value = []
  })

  it('pokazuje „Zakończ” już podczas ładowania modeli, żeby dało się anulować start', async () => {
    harness.refs.status.value = 'loading'
    const wrapper = mountView()

    const stopButton = wrapper.find('[data-testid="live-mass-stop-btn"]')
    expect(stopButton.exists()).toBe(true)
    await stopButton.trigger('click')
    expect(harness.stop).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('przewija do najnowszego napisu także wtedy, gdy lista jest już przycięta do 200 elementów', async () => {
    const capped: Subtitle[] = Array.from({ length: 200 }, (_, index) => ({
      id: index + 1,
      sourceText: `Verbum ${index + 1}.`,
      translatedText: `Słowo ${index + 1}.`,
    }))
    harness.refs.status.value = 'listening'
    harness.refs.subtitles.value = capped
    const wrapper = mountView()
    await flushPromises()
    harness.scrollToLatest.mockClear()

    harness.refs.subtitles.value = [
      ...capped.slice(1),
      { id: 201, sourceText: 'Verbum 201.', translatedText: 'Słowo 201.' },
    ]
    await flushPromises()

    expect(harness.scrollToLatest).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('nie renderuje własnego h1, bo nagłówek strony należy do AppShell', () => {
    const wrapper = mountView()

    expect(wrapper.find('h1').exists()).toBe(false)
  })

  it('ukrywa „Zakończ”, gdy sesja nie trwa, nawet przy widocznych napisach', () => {
    harness.refs.subtitles.value = oneSubtitle

    const wrapper = mountView()

    expect(wrapper.find('[data-testid="live-mass-stop-btn"]').exists()).toBe(false)
  })

  it('pokazuje „Zakończ” podczas słuchania', () => {
    harness.refs.status.value = 'listening'
    harness.refs.subtitles.value = oneSubtitle

    const wrapper = mountView()

    expect(wrapper.find('[data-testid="live-mass-stop-btn"]').exists()).toBe(true)
  })

  it('rysuje przyciski sterowania jako obrysowane, żeby tekst był czytelny na ciemnym panelu', () => {
    harness.refs.status.value = 'listening'
    harness.refs.subtitles.value = oneSubtitle
    const listening = mountView()

    expect(listening.find('[data-testid="live-mass-pause-btn"]').classes()).toContain('q-btn--outline')
    expect(listening.find('[data-testid="live-mass-stop-btn"]').classes()).toContain('q-btn--outline')

    harness.refs.status.value = 'paused'
    const paused = mountView()

    expect(paused.find('[data-testid="live-mass-resume-btn"]').classes()).toContain('q-btn--outline')
  })

  it('pokazuje podetap ładowania Whisper/tłumacza, aktywne rozpoznawanie mowy i przycisk ponowienia błędu', async () => {
    harness.refs.status.value = 'loading'
    harness.refs.activeStage.value = 'loading-stt'
    const wrapper = mountView()

    const loadingCard = wrapper.get('[data-testid="live-mass-loading"]')
    expect(loadingCard.text()).toContain(i18n.global.t('liveMass.stageLoadingStt'))
    expect(loadingCard.text()).toContain(i18n.global.t('liveMass.etaLoading'))

    harness.refs.status.value = 'listening'
    harness.refs.activeStage.value = 'transcribing'
    await flushPromises()
    expect(wrapper.get('[data-testid="live-mass-processing"]').text()).toContain(
      i18n.global.t('liveMass.stageTranscribing'),
    )

    harness.refs.status.value = 'error'
    harness.refs.activeStage.value = null
    harness.refs.error.value = 'Nie udało się wczytać modeli mszy.'
    await flushPromises()

    await wrapper.get('[data-testid="live-mass-retry-btn"]').trigger('click')
    expect(harness.start).toHaveBeenCalled()
  })

  it('renderuje wybór rozmiaru lokalnego Whispera i tryb dostawcy bez automatycznego pobierania', () => {
    const wrapper = mountView()
    expect(wrapper.find('[data-testid="live-provider-badge"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="live-stt-size-select"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="live-stt-spec"]').exists()).toBe(true)
  })
})
