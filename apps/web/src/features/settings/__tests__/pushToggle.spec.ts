/**
 * Testy przełącznika powiadomień push (E5, C-03).
 * Moduł `pwa/push` i store sesji są atrapami - zero prawdziwych zgód.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { Quasar, QToggle } from 'quasar'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fail, ok } from '@ordynariat/shared'
import PushToggle from '../components/PushToggle.vue'
import { useSessionStore } from '@/stores/session'
import { isIosWithoutStandalone, isPushSupported, subscribeToPush, unsubscribeFromPush } from '@/pwa/push'
import i18n from '@/i18n'

vi.mock('@/pwa/push', () => ({
  PUSH_CONSENT_VERSION: '2026-01',
  isPushSupported: vi.fn(),
  isIosWithoutStandalone: vi.fn(),
  subscribeToPush: vi.fn(),
  unsubscribeFromPush: vi.fn(),
}))

vi.mock('@/stores/session', () => ({ useSessionStore: vi.fn() }))

const mockIsSupported = vi.mocked(isPushSupported)
const mockIsIos = vi.mocked(isIosWithoutStandalone)
const mockSubscribe = vi.mocked(subscribeToPush)
const mockUnsubscribe = vi.mocked(unsubscribeFromPush)
const mockUseSessionStore = vi.mocked(useSessionStore)

const installSession = (subscriptions: ReadonlyArray<{ id: string }>) => {
  const listCurrentUser = vi.fn(async () => ok([...subscriptions] as never))
  mockUseSessionStore.mockReturnValue({
    userId: 'uzytkownik-1',
    loadRepos: async () => ({ pushSubscriptions: { listCurrentUser } }),
  } as unknown as ReturnType<typeof useSessionStore>)
  return { listCurrentUser }
}

const mountToggle = (props: { pilgrimageId: string; privacyPolicyUrl?: string } = { pilgrimageId: 'p1' }) =>
  mount(PushToggle, {
    props,
    // Quasar: plugin daje `$q`, komponent rejestrujemy jawnie (w Vitest nie
    // rejestruje się sam jak w aplikacji - por. calendarFeedCard.spec.ts).
    global: { plugins: [Quasar, i18n], components: { QToggle } },
  })

describe('PushToggle', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUnsubscribe.mockResolvedValue(ok(undefined))
  })

  it('iOS bez standalone: przełącznik nieaktywny, instrukcja widoczna, zero próśb o zgodę', async () => {
    mockIsSupported.mockReturnValue(true)
    mockIsIos.mockReturnValue(true)
    const { listCurrentUser } = installSession([])
    mockSubscribe.mockResolvedValue(ok({ id: 's' } as never))

    const wrapper = mountToggle()
    await flushPromises()

    expect(wrapper.find('[data-testid="push-ios-install"]').exists()).toBe(true)
    expect(wrapper.findComponent(QToggle).props('disable')).toBe(true)
    // Żadnej próby subskrypcji ani sprawdzenia zgody systemowej.
    expect(mockSubscribe).not.toHaveBeenCalled()
    expect(listCurrentUser).not.toHaveBeenCalled()
  })

  it('włączenie zapisuje zgodę z wersją 2026-01', async () => {
    mockIsSupported.mockReturnValue(true)
    mockIsIos.mockReturnValue(false)
    installSession([])
    mockSubscribe.mockResolvedValue(ok({ id: 'nowa' } as never))

    const wrapper = mountToggle({ pilgrimageId: 'pielgrzymka-1' })
    await flushPromises()

    await wrapper.findComponent(QToggle).vm.$emit('update:model-value', true)
    await flushPromises()

    expect(mockSubscribe).toHaveBeenCalledTimes(1)
    expect(mockSubscribe).toHaveBeenCalledWith({
      pilgrimageId: 'pielgrzymka-1',
      userId: 'uzytkownik-1',
      consentVersion: '2026-01',
    })
    expect(wrapper.findComponent(QToggle).props('modelValue')).toBe(true)
  })

  it('NEGATYWNY: wyłączenie woła unsubscribe dokładnie raz i nie woła subscribe', async () => {
    mockIsSupported.mockReturnValue(true)
    mockIsIos.mockReturnValue(false)
    installSession([{ id: 'istniejaca' }])

    const wrapper = mountToggle()
    await flushPromises()
    expect(wrapper.findComponent(QToggle).props('modelValue')).toBe(true)

    await wrapper.findComponent(QToggle).vm.$emit('update:model-value', false)
    await flushPromises()

    expect(mockUnsubscribe).toHaveBeenCalledTimes(1)
    expect(mockSubscribe).not.toHaveBeenCalled()
    expect(wrapper.findComponent(QToggle).props('modelValue')).toBe(false)
  })

  it('NEGATYWNY: odmowa zgody pokazuje komunikat i przełącznik wraca do wyłączenia', async () => {
    mockIsSupported.mockReturnValue(true)
    mockIsIos.mockReturnValue(false)
    installSession([])
    mockSubscribe.mockResolvedValue(fail({ kind: 'forbidden', message: 'Zablokowane.', retryable: false }))

    const wrapper = mountToggle()
    await flushPromises()

    await wrapper.findComponent(QToggle).vm.$emit('update:model-value', true)
    await flushPromises()

    expect(wrapper.find('[data-testid="push-denied"]').exists()).toBe(true)
    expect(wrapper.findComponent(QToggle).props('modelValue')).toBe(false)
    expect(wrapper.findComponent(QToggle).props('disable')).toBe(false)
  })

  it('bez wsparcia push sekcja jest ukryta', async () => {
    mockIsSupported.mockReturnValue(false)
    mockIsIos.mockReturnValue(false)
    installSession([])

    const wrapper = mountToggle()
    await flushPromises()

    expect(wrapper.find('[data-testid="push-toggle"]').exists()).toBe(false)
  })
})
