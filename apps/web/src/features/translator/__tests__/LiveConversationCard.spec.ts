import { mount } from '@vue/test-utils'
import { QBanner, QBtn, QCard, QCardSection, QCheckbox, QIcon, QSelect, QSpinner, Quasar } from 'quasar'
import type { Ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import type {
  ConversationErrorCode,
  ConversationSpeaker,
  ConversationStatus,
  ConversationUtterance,
} from '../useLiveConversation'
import LiveConversationCard from '../LiveConversationCard.vue'

interface ConversationMockRefs {
  status: Ref<ConversationStatus>
  errorCode: Ref<ConversationErrorCode | null>
  utterances: Ref<ConversationUtterance[]>
  recordingSpeaker: Ref<ConversationSpeaker | null>
  otherLang: Ref<'fr'>
  consent: Ref<boolean>
}

const harness = vi.hoisted(() => ({
  refs: null as unknown as ConversationMockRefs,
  startRecording: vi.fn(),
  stopRecording: vi.fn(),
  acceptConsent: vi.fn(),
  revokeConsent: vi.fn(),
  clear: vi.fn(),
}))

vi.mock('../useLiveConversation', async () => {
  const { ref } = await import('vue')
  const refs: ConversationMockRefs = {
    status: ref<ConversationStatus>('idle'),
    errorCode: ref<ConversationErrorCode | null>(null),
    utterances: ref<ConversationUtterance[]>([]),
    recordingSpeaker: ref<ConversationSpeaker | null>(null),
    otherLang: ref<'fr'>('fr'),
    consent: ref(true),
  }
  harness.refs = refs
  return {
    useLiveConversation: () => ({
      ...refs,
      startRecording: harness.startRecording,
      stopRecording: harness.stopRecording,
      acceptConsent: harness.acceptConsent,
      revokeConsent: harness.revokeConsent,
      clear: harness.clear,
    }),
  }
})

const mountCard = () =>
  mount(LiveConversationCard, {
    global: {
      plugins: [Quasar, i18n],
      components: { QBanner, QBtn, QCard, QCardSection, QCheckbox, QIcon, QSelect, QSpinner },
    },
  })

describe('LiveConversationCard (ADR-0099)', () => {
  beforeEach(() => {
    harness.startRecording.mockClear()
    harness.stopRecording.mockClear()
    harness.acceptConsent.mockClear()
    harness.revokeConsent.mockClear()
    harness.clear.mockClear()
    const refs = harness.refs
    refs.status.value = 'idle'
    refs.errorCode.value = null
    refs.utterances.value = []
    refs.recordingSpeaker.value = null
    refs.otherLang.value = 'fr'
    refs.consent.value = true
  })

  it('ma dwa duże przyciski mówcy (64 px) i wybór języka bez polskiego', async () => {
    const wrapper = mountCard()
    const pl = wrapper.find('[data-testid="translator-conversation-speak-pl"]')
    const other = wrapper.find('[data-testid="translator-conversation-speak-other"]')
    expect(pl.text()).toContain('Mówię po polsku')
    expect(other.text()).toContain('Mówię po: francuski')
    expect(pl.attributes('style')).toContain('min-height: 64px')
    expect(pl.attributes('style')).toContain('min-width: 64px')
    expect(other.attributes('style')).toContain('min-height: 64px')
    expect(other.attributes('style')).toContain('min-width: 64px')

    await pl.trigger('click')
    expect(harness.startRecording).toHaveBeenCalledWith('pl')
    await other.trigger('click')
    expect(harness.startRecording).toHaveBeenCalledWith('other')

    const select = wrapper.findComponent(QSelect)
    expect(select.props('modelValue')).toBe('fr')
    const options = select.props('options') as Array<{ value: string }>
    expect(options.some((option) => option.value === 'pl')).toBe(false)
    expect(options.some((option) => option.value === 'fr')).toBe(true)
  })

  it('bez zgody blokuje przyciski i pokazuje podpowiedź, zgoda wywołuje acceptConsent', async () => {
    harness.refs.consent.value = false
    const wrapper = mountCard()
    expect(
      wrapper.find('[data-testid="translator-conversation-speak-pl"]').attributes('disabled'),
    ).toBeDefined()
    expect(wrapper.find('[data-testid="translator-conversation-consent-hint"]').exists()).toBe(true)
    const checkbox = wrapper.findComponent(QCheckbox)
    expect(checkbox.classes()).toContain('utd-conversation-touch')
    checkbox.vm.$emit('update:modelValue', true)
    expect(harness.acceptConsent).toHaveBeenCalledTimes(1)
  })

  it('stan nagrywania pokazuje Stop (64 px) i komunikat mówcy', async () => {
    harness.refs.status.value = 'recording'
    harness.refs.recordingSpeaker.value = 'other'
    const wrapper = mountCard()
    expect(wrapper.find('[data-testid="translator-conversation-recording"]').text()).toContain(
      'Nagrywam po: francuski…',
    )
    const stop = wrapper.find('[data-testid="translator-conversation-stop"]')
    expect(stop.attributes('style')).toContain('min-height: 64px')
    expect(wrapper.find('[data-testid="translator-conversation-speak-pl"]').exists()).toBe(false)
    await stop.trigger('click')
    expect(harness.stopRecording).toHaveBeenCalledTimes(1)
  })

  it('stan przetwarzania pokazuje spinner i blokuje przyciski mówcy', () => {
    harness.refs.status.value = 'processing'
    const wrapper = mountCard()
    expect(wrapper.find('[data-testid="translator-conversation-processing"]').text()).toContain(
      'Przetwarzam wypowiedź…',
    )
    expect(wrapper.find('[data-testid="translator-conversation-speak-pl"]').exists()).toBe(false)
  })

  it('pokazuje jawny komunikat offline zamiast pustego ekranu', () => {
    harness.refs.status.value = 'offline'
    harness.refs.errorCode.value = 'OFFLINE'
    const wrapper = mountCard()
    const offline = wrapper.find('[data-testid="translator-conversation-offline"]')
    expect(offline.exists()).toBe(true)
    expect(offline.text()).toContain('Brak internetu')
    expect(wrapper.find('[data-testid="translator-conversation-error"]').exists()).toBe(false)
  })

  it('mapuje kod błędu na polski komunikat', () => {
    harness.refs.status.value = 'error'
    harness.refs.errorCode.value = 'AUTH'
    const wrapper = mountCard()
    expect(wrapper.find('[data-testid="translator-conversation-error"]').text()).toContain(
      'wymaga zalogowania',
    )
  })

  it('pokazuje komunikat o funkcji wyłączonej dla grupy', () => {
    harness.refs.status.value = 'error'
    harness.refs.errorCode.value = 'DISABLED'
    const wrapper = mountCard()
    expect(wrapper.find('[data-testid="translator-conversation-error"]').text()).toContain(
      'Funkcja wyłączona dla Twojej grupy',
    )
  })

  it('rysuje dymki naprzemiennie z transkrypcją i tłumaczeniem oraz czyści historię', async () => {
    harness.refs.utterances.value = [
      {
        id: 1,
        speaker: 'pl',
        sourceLang: 'pl',
        targetLang: 'fr',
        sourceText: 'Dzień dobry',
        translatedText: 'Bonjour',
        durationMs: 1200,
      },
      {
        id: 2,
        speaker: 'other',
        sourceLang: 'fr',
        targetLang: 'pl',
        sourceText: 'Merci',
        translatedText: 'Dziękuję',
        durationMs: 900,
      },
    ]
    const wrapper = mountCard()
    const own = wrapper.find('[data-testid="translator-conversation-bubble-pl"]')
    const other = wrapper.find('[data-testid="translator-conversation-bubble-other"]')
    expect(own.text()).toContain('Bonjour')
    expect(own.text()).toContain('Dzień dobry')
    expect(other.text()).toContain('Dziękuję')
    expect(other.text()).toContain('Merci')
    expect(wrapper.find('[data-testid="translator-conversation-empty"]').exists()).toBe(false)
    await wrapper.find('[data-testid="translator-conversation-clear"]').trigger('click')
    expect(harness.clear).toHaveBeenCalledTimes(1)
  })

  it('pokazuje pusty stan historii, gdy nic jeszcze nie powiedziano', () => {
    const wrapper = mountCard()
    expect(wrapper.find('[data-testid="translator-conversation-empty"]').text()).toContain(
      'Historia rozmowy jest pusta',
    )
  })
})
