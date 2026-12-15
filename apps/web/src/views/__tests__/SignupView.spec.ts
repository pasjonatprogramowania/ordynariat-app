/**
 * PR-01: widok zapisu musi obsłużyć gościa (publiczna lista) i zalogowanego
 * (rekord powiązany z `user`). Test komponentowy nie dotyka sieci - repozytoria
 * są atrapami.
 *
 * Kontrakt po zmianie: pola militaryUnit/rank/position (wymagane), zgody
 * processing+image (obie wymagane, przycisk disabled bez nich), BEZ starych
 * pol rozmiaru, zdrowia i kontaktu alarmowego. Picker pielgrzymki
 * zawsze gdy lista publiczna niepusta (tez dla usera z przypisana).
 */
import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCheckbox, QForm, QInput, QSelect, Quasar } from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import SignupView from '../SignupView.vue'

const { repos } = vi.hoisted(() => ({
  repos: {
    pilgrimages: { publicSignupOptions: vi.fn() },
    participants: { create: vi.fn() },
  },
}))

const sessionState = {
  isAuthenticated: false,
  userId: null as string | null,
  loadRepos: vi.fn(async () => repos),
}

const pilgrimageState = {
  active: null as null | { id: string; name: string; enrollmentOpen: boolean; privacyPolicyUrl?: string },
  loading: false,
}

vi.mock('@/stores/session', () => ({ useSessionStore: () => sessionState }))
vi.mock('@/stores/pilgrimage', () => ({ usePilgrimageStore: () => pilgrimageState }))
vi.mock('@/app/queue', () => ({ writeQueue: { enqueue: vi.fn() } }))

const { scrollToElement } = vi.hoisted(() => ({ scrollToElement: vi.fn() }))
vi.mock('@/utils/scroll', () => ({ scrollToElement }))

const DRAFT_KEY = 'ordynariat:signup:draft'

const readDraft = (): Record<string, unknown> | null => {
  const raw = sessionStorage.getItem(DRAFT_KEY)
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : null
}

const openPilgrimage = {
  id: 'p1',
  name: 'Pielgrzymka otwarta',
  slug: 'otwarta-2026',
  startDate: '2026-08-15',
  endDate: '2026-08-20',
  enrollmentOpen: true,
}

async function mountView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/zapis', name: 'zapis', component: SignupView },
      { path: '/moje-konto', name: 'moje-konto', component: { template: '<div />' } },
    ],
  })
  await router.push('/zapis')
  await router.isReady()

  const wrapper = mount(SignupView, {
    global: {
      plugins: [Quasar, i18n, router],
      components: { QBanner, QBtn, QCheckbox, QForm, QInput, QSelect },
    },
  })
  await flushPromises()
  return wrapper
}

const fillRequired = async (wrapper: Awaited<ReturnType<typeof mountView>>, email: string) => {
  await wrapper.get('input[name="first-name"]').setValue('Jan')
  await wrapper.get('input[name="last-name"]').setValue('Przykładowy')
  await wrapper.get('input[name="email"]').setValue(email)
  await wrapper.get('input[name="phone"]').setValue('600100200')
  await wrapper.get('input[name="military-unit"]').setValue('JW 1234')
  await wrapper.get('input[name="rank"]').setValue('szer.')
  await wrapper.get('input[name="position"]').setValue('Kierowca')
  const processing = wrapper.get('[data-testid="consent-processing"]').findComponent({ name: 'QCheckbox' })
  processing.vm.$emit('update:modelValue', true)
  const image = wrapper.get('[data-testid="consent-image"]').findComponent({ name: 'QCheckbox' })
  image.vm.$emit('update:modelValue', true)
  await flushPromises()
}

describe('SignupView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    sessionStorage.clear()
    sessionState.isAuthenticated = false
    sessionState.userId = null
    pilgrimageState.active = null
    pilgrimageState.loading = false
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
    repos.pilgrimages.publicSignupOptions.mockReset()
    repos.participants.create.mockReset()
    repos.pilgrimages.publicSignupOptions.mockResolvedValue({ ok: true, data: [openPilgrimage] })
    repos.participants.create.mockResolvedValue({ ok: true, data: {} })
    vi.mocked(scrollToElement).mockClear()
  })

  it('gość widzi publiczną listę i formularz zapisu', async () => {
    const wrapper = await mountView()

    expect(wrapper.find('[data-testid="signup-pilgrimage"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="registration-form"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Pielgrzymka otwarta')
  })

  it('picker pielgrzymki widoczny też dla usera z przypisaną pielgrzymką', async () => {
    pilgrimageState.active = {
      id: 'p1',
      name: 'Pielgrzymka otwarta',
      enrollmentOpen: true,
    }
    const wrapper = await mountView()

    expect(wrapper.find('[data-testid="signup-pilgrimage"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="registration-form"]').exists()).toBe(true)
  })

  it('nie ma starych pól: rozmiar koszulki, zdrowie, osoba/telefon alarmowy', async () => {
    const wrapper = await mountView()

    expect(wrapper.find('[name="shirt-size"]').exists()).toBe(false)
    expect(wrapper.find('[name="health-notes"]').exists()).toBe(false)
    expect(wrapper.find('[name="emergency-contact-name"]').exists()).toBe(false)
    expect(wrapper.find('[name="emergency-contact-phone"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="signup-health-notes"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="consent-health"]').exists()).toBe(false)
  })

  it('są nowe wymagane pola: jednostka, stopień, stanowisko', async () => {
    const wrapper = await mountView()

    expect(wrapper.find('input[name="military-unit"]').exists()).toBe(true)
    expect(wrapper.find('input[name="rank"]').exists()).toBe(true)
    expect(wrapper.find('input[name="position"]').exists()).toBe(true)
  })

  it('przycisk zapisu jest nieaktywny dopóki obie zgody nie są zaznaczone', async () => {
    const wrapper = await mountView()
    const submit = () => wrapper.get('[data-testid="registration-submit"]')

    expect(submit().attributes('disabled')).toBeDefined()

    const processing = wrapper.get('[data-testid="consent-processing"]').findComponent({ name: 'QCheckbox' })
    processing.vm.$emit('update:modelValue', true)
    await flushPromises()
    // Sama zgoda processing nie wystarcza - brakuje image.
    expect(submit().attributes('disabled')).toBeDefined()

    const image = wrapper.get('[data-testid="consent-image"]').findComponent({ name: 'QCheckbox' })
    image.vm.$emit('update:modelValue', true)
    await wrapper.get('input[name="first-name"]').setValue('Jan')
    await wrapper.get('input[name="last-name"]').setValue('Przykładowy')
    await wrapper.get('input[name="email"]').setValue('jan@example.com')
    await wrapper.get('input[name="phone"]').setValue('600100200')
    await wrapper.get('input[name="military-unit"]').setValue('JW 1234')
    await wrapper.get('input[name="rank"]').setValue('szer.')
    await wrapper.get('input[name="position"]').setValue('Kierowca')
    await flushPromises()
    expect(submit().attributes('disabled')).toBeUndefined()
  })

  it('zalogowany zapis wysyła userId i prowadzi do konta', async () => {
    sessionState.isAuthenticated = true
    sessionState.userId = 'u1'
    const wrapper = await mountView()

    await fillRequired(wrapper, 'jan@example.com')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(repos.participants.create).toHaveBeenCalledWith(
      expect.objectContaining({ pilgrimageId: 'p1', userId: 'u1' }),
      expect.anything(),
    )
    expect(wrapper.find('[data-testid="signup-done"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="signup-account-link"]').exists()).toBe(true)
  })

  it('403 zamienia się w czytelny komunikat o zamkniętych zapisach', async () => {
    sessionState.isAuthenticated = true
    sessionState.userId = 'u1'
    repos.participants.create.mockResolvedValue({
      ok: false,
      error: { kind: 'forbidden', message: 'Forbidden', status: 403, retryable: false },
    })
    const wrapper = await mountView()

    await fillRequired(wrapper, 'jan@example.com')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.text()).toContain('Zapisy na tę pielgrzymkę są zamknięte lub nie masz do niej dostępu.')
  })

  it('szkic w sessionStorage nie zawiera PESEL (identyfikator)', async () => {
    const wrapper = await mountView()

    await wrapper.get('input[name="first-name"]').setValue('Jan')
    await wrapper.get('input[name="military-unit"]').setValue('JW 1234')
    await flushPromises()

    const draft = readDraft()
    expect(draft).not.toBeNull()
    expect(draft).not.toHaveProperty('pesel')
    expect(draft).toHaveProperty('firstName', 'Jan')
    expect(draft).toHaveProperty('militaryUnit', 'JW 1234')
  })

  it('przywracanie szkicu odrzuca PESEL z zapisów sprzed poprawki', async () => {
    sessionStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({ firstName: 'Jan', pesel: '90010112345', militaryUnit: 'JW 1234' }),
    )
    await mountView()
    await flushPromises()

    const draft = readDraft()
    expect(draft).not.toBeNull()
    expect(draft).not.toHaveProperty('pesel')
    expect(draft).toHaveProperty('firstName', 'Jan')
    expect(draft).toHaveProperty('militaryUnit', 'JW 1234')
  })

  it('szkic jest czyszczony po skutecznym zapisie', async () => {
    sessionState.isAuthenticated = true
    sessionState.userId = 'u1'
    const wrapper = await mountView()

    await fillRequired(wrapper, 'jan@example.com')
    await flushPromises()
    expect(readDraft()).not.toBeNull()

    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull()
  })

  it('szkic jest czyszczony przy unmount widoku', async () => {
    const wrapper = await mountView()

    await wrapper.get('input[name="first-name"]').setValue('Jan')
    await flushPromises()
    expect(readDraft()).not.toBeNull()

    wrapper.unmount()

    expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull()
  })

  it('brak nowych wymaganych pól blokuje wysyłkę i przewija do błędu', async () => {
    const wrapper = await mountView()

    await wrapper.get('input[name="first-name"]').setValue('Jan')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(repos.participants.create).not.toHaveBeenCalled()
    const firstError = wrapper.find('.q-field--error')
    expect(firstError.exists()).toBe(true)
    expect(scrollToElement).toHaveBeenCalledWith(firstError.element, expect.any(Number))
  })

  it('pusty submit przewija do pierwszego błędu pola', async () => {
    const wrapper = await mountView()

    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(repos.participants.create).not.toHaveBeenCalled()
    const errors = wrapper.findAll('.q-field--error')
    expect(errors.length).toBeGreaterThan(0)
    expect(scrollToElement).toHaveBeenCalledWith(errors[0]!.element, expect.any(Number))
  })

  it('błąd formatu telefonu jest po polsku, bez surowego klucza i18n', async () => {
    const wrapper = await mountView()

    await fillRequired(wrapper, 'jan@example.com')
    await wrapper.get('input[name="phone"]').setValue('123')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.text()).toContain('Podaj numer telefonu')
    expect(wrapper.text()).not.toContain('validation.phone')
    expect(repos.participants.create).not.toHaveBeenCalled()
  })

  it('błąd listy pielgrzymek daje ponowienie zamiast komunikatu o braku pielgrzymek', async () => {
    repos.pilgrimages.publicSignupOptions.mockResolvedValue({
      ok: false,
      error: { kind: 'network', message: 'Boom', status: 500, retryable: true },
    })
    const wrapper = await mountView()

    expect(wrapper.text()).toContain('Boom')
    expect(wrapper.text()).not.toContain('Brak dostępnych pielgrzymek')
    const retry = wrapper.get('[data-testid="signup-retry"]')

    repos.pilgrimages.publicSignupOptions.mockResolvedValue({ ok: true, data: [openPilgrimage] })
    await retry.trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="registration-form"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('Boom')
  })

  it('błąd zapisu nie pokazuje przycisku ponowienia listy i nie przeładowuje listy', async () => {
    sessionState.isAuthenticated = true
    sessionState.userId = 'u1'
    repos.participants.create.mockResolvedValue({
      ok: false,
      error: { kind: 'forbidden', message: 'Forbidden', status: 403, retryable: false },
    })
    const wrapper = await mountView()

    await fillRequired(wrapper, 'jan@example.com')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.text()).toContain('Zapisy na tę pielgrzymkę są zamknięte lub nie masz do niej dostępu.')
    expect(wrapper.find('[data-testid="signup-retry"]').exists()).toBe(false)
    expect(repos.pilgrimages.publicSignupOptions).toHaveBeenCalledTimes(1)
  })

  it('nie dubluje nazwy pielgrzymki, gdy widoczny jest picker', async () => {
    const wrapper = await mountView()

    expect(wrapper.find('[data-testid="signup-pilgrimage"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="signup-pilgrimage-name"]').exists()).toBe(false)
  })
})
