import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCard, QCardSection, QIcon, QInput, QSelect, Quasar } from 'quasar'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import AnonymousFeedbackView from '../AnonymousFeedbackView.vue'

interface FeedbackState {
  anonymousEnabled: boolean
  loading: boolean
  error: string | null
  submitAnonymous: ReturnType<typeof vi.fn>
}

interface SessionState {
  isAuthenticated: boolean
}

const harness = vi.hoisted(() => ({
  feedback: null as unknown as FeedbackState,
  session: null as unknown as SessionState,
}))

vi.mock('@/stores/feedback', async () => {
  const { reactive } = await import('vue')
  const state = reactive({
    anonymousEnabled: false,
    loading: false,
    error: null as string | null,
    submitAnonymous: vi.fn(async () => true),
  })
  harness.feedback = state
  return { useFeedbackStore: () => state }
})

vi.mock('@/stores/session', async () => {
  const { reactive } = await import('vue')
  const state = reactive({ isAuthenticated: false })
  harness.session = state
  return { useSessionStore: () => state }
})

vi.mock('@/app/notifyLater', () => ({ notifyLater: vi.fn() }))

const mountView = () =>
  mount(AnonymousFeedbackView, {
    global: {
      plugins: [Quasar, i18n],
      components: { QBanner, QBtn, QCard, QCardSection, QIcon, QInput, QSelect },
    },
  })

beforeEach(() => {
  harness.feedback.anonymousEnabled = false
  harness.feedback.loading = false
  harness.feedback.error = null
  harness.feedback.submitAnonymous.mockClear()
  harness.session.isAuthenticated = false
})

describe('AnonymousFeedbackView', () => {
  it('przy wyłączonym przełączniku pokazuje komunikat i nie renderuje formularza', () => {
    const wrapper = mountView()

    expect(wrapper.find('[data-testid="feedback-disabled"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="feedback-send"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="feedback-message"]').exists()).toBe(false)
  })

  it('bez logowania pokazuje bramkę logowania i nie renderuje formularza', () => {
    harness.feedback.anonymousEnabled = true
    const wrapper = mountView()

    expect(wrapper.find('[data-testid="feedback-login-required"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="feedback-login"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="feedback-send"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="feedback-message"]').exists()).toBe(false)
  })

  it('po zalogowaniu renderuje informację o anonimowości w wyrównanym wierszu', () => {
    harness.feedback.anonymousEnabled = true
    harness.session.isAuthenticated = true
    const wrapper = mountView()

    const card = wrapper.findComponent(QCard)
    expect(card.exists()).toBe(true)
    const row = card.find('.info-note')
    expect(row.exists()).toBe(true)
    // q-gutter-* dawał ikonie margines, którego tekst (q-ma-none) nie miał: ikona uciekała w dół i dotykała tekstu.
    expect(row.classes()).not.toContain('q-gutter-sm')
    expect(row.find('.info-note__icon').exists()).toBe(true)
    expect(row.find('.info-note__text').text()).not.toBe('')
  })

  it('nie wysyła opinii bez kategorii i treści', async () => {
    harness.feedback.anonymousEnabled = true
    harness.session.isAuthenticated = true
    const wrapper = mountView()

    await wrapper.find('[data-testid="feedback-send"]').trigger('click')
    await flushPromises()

    expect(harness.feedback.submitAnonymous).not.toHaveBeenCalled()
  })

  it('wysyła opinię z wybranymi polami i czyści formularz', async () => {
    harness.feedback.anonymousEnabled = true
    harness.session.isAuthenticated = true
    const wrapper = mountView()

    await wrapper.findAllComponents(QSelect)[0]!.vm.$emit('update:modelValue', 'suggestion')
    await flushPromises()
    await wrapper.findAllComponents(QSelect)[1]!.vm.$emit('update:modelValue', 'other')
    await flushPromises()
    await wrapper.find('[data-testid="feedback-university-other"]').setValue('PW')
    await wrapper.find('[data-testid="feedback-message"]').setValue('Więcej wody na postojach')
    await flushPromises()

    await wrapper.find('[data-testid="feedback-send"]').trigger('click')
    await flushPromises()

    expect(harness.feedback.submitAnonymous).toHaveBeenCalledWith({
      category: 'suggestion',
      message: 'Więcej wody na postojach',
      university: 'other',
      universityOther: 'PW',
      gender: 'not_specified',
      age: 'not_specified',
    })
    expect((wrapper.find('[data-testid="feedback-message"]').element as HTMLTextAreaElement).value).toBe('')
  })
})
