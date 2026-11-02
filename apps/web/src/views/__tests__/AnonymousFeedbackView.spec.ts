import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCard, QIcon, QInput, QSelect, Quasar } from 'quasar'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import AnonymousFeedbackView from '../AnonymousFeedbackView.vue'

interface FeedbackState {
  anonymousEnabled: boolean
  loading: boolean
  error: string | null
  submitAnonymous: ReturnType<typeof vi.fn>
}

const harness = vi.hoisted(() => ({ state: null as unknown as FeedbackState }))

vi.mock('@/stores/feedback', async () => {
  const { reactive } = await import('vue')
  const state = reactive({
    anonymousEnabled: false,
    loading: false,
    error: null as string | null,
    submitAnonymous: vi.fn(async () => true),
  })
  harness.state = state
  return { useFeedbackStore: () => state }
})

vi.mock('@/app/notifyLater', () => ({ notifyLater: vi.fn() }))

const mountView = () =>
  mount(AnonymousFeedbackView, {
    global: {
      plugins: [Quasar, i18n],
      components: { QBanner, QBtn, QCard, QIcon, QInput, QSelect },
    },
  })

beforeEach(() => {
  harness.state.anonymousEnabled = false
  harness.state.loading = false
  harness.state.error = null
  harness.state.submitAnonymous.mockClear()
})

describe('AnonymousFeedbackView', () => {
  it('przy wyłączonym przełączniku pokazuje komunikat i nie renderuje formularza', () => {
    const wrapper = mountView()

    expect(wrapper.find('[data-testid="feedback-disabled"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="feedback-send"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="feedback-message"]').exists()).toBe(false)
  })

  it('nie wysyła opinii bez kategorii i treści', async () => {
    harness.state.anonymousEnabled = true
    const wrapper = mountView()

    await wrapper.find('[data-testid="feedback-send"]').trigger('click')
    await flushPromises()

    expect(harness.state.submitAnonymous).not.toHaveBeenCalled()
  })

  it('wysyła opinię anonimową z wybranymi polami i czyści formularz', async () => {
    harness.state.anonymousEnabled = true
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

    expect(harness.state.submitAnonymous).toHaveBeenCalledWith({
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
