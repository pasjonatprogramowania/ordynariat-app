/**
 * UserEmailDialog (audyt walidacji): błąd adresu widoczny przy polu,
 * nie tylko w bannerze (`:error`/`:error-message` na q-input).
 * Test na prawdziwym dialogu Quasara (teleport do body).
 */
import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCard, QCardActions, QCardSection, QDialog, QInput, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AdminUser } from '@ordynariat/shared'
import UserEmailDialog from '../UserEmailDialog.vue'

const mocks = vi.hoisted(() => ({ changeEmail: vi.fn() }))

vi.mock('@/stores/adminSession', () => {
  const repos = { users: { changeEmail: mocks.changeEmail } }
  return {
    useAdminSessionStore: () => ({ repos }),
    adminRepos: repos,
  }
})

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  messages: {
    pl: {
      users: {
        emailTitle: 'Zmiana adresu e-mail',
        emailWarning: 'Kod OTP trafi na nowy adres.',
        emailLabel: 'Nowy adres e-mail',
        emailChanged: 'Zapisano.',
      },
      validation: {
        email: 'Podaj poprawny adres e-mail.',
      },
      common: { cancel: 'Anuluj', save: 'Zapisz', error: 'Błąd' },
    },
  },
})

const user = {
  id: 'a1',
  email: 'admin@example.com',
  role: 'admin',
  updatedAt: '2026-11-06 10:00:00.000Z',
} as unknown as AdminUser

const mountDialog = () =>
  mount(UserEmailDialog, {
    props: { modelValue: true, user },
    global: {
      plugins: [Quasar, i18n],
      components: { QBanner, QBtn, QCard, QCardActions, QCardSection, QDialog, QInput },
    },
    attachTo: document.body,
  })

afterEach(() => {
  document.body.innerHTML = ''
  mocks.changeEmail.mockReset()
})

describe('UserEmailDialog — v-model', () => {
  it('anulowanie emituje update:modelValue z false', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    const cancel = Array.from(document.body.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Anuluj'),
    )
    if (!cancel) throw new Error('brak przycisku Anuluj')
    cancel.click()
    await flushPromises()

    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    wrapper.unmount()
  })
})

describe('UserEmailDialog — błąd przy polu', () => {
  it('zły adres pokazuje błąd na q-input i nie woła API', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    const input = wrapper.findComponent(QInput)
    await input.setValue('nie-email')
    await flushPromises()

    const saveButton = wrapper
      .findAllComponents(QBtn)
      .find((button) => button.attributes('data-testid') === 'admin-user-email-change')
    expect(saveButton).toBeDefined()
    await saveButton?.trigger('click')
    await flushPromises()

    expect(mocks.changeEmail).not.toHaveBeenCalled()
    const after = wrapper.findComponent(QInput)
    expect(after.props('error')).toBe(true)
    expect(String(after.props('errorMessage'))).toContain('Podaj poprawny adres e-mail.')

    wrapper.unmount()
  })
})
