/**
 * Dialog zgody papierowej: własny typ zgody (other) + zapis relacji uczestnika.
 * QDialog teleportuje treść do body — asercje na testid w document.body.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { QBanner, QBtn, QCard, QCardActions, QCardSection, QDialog, QInput, QSelect, Quasar } from 'quasar'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import PaperConsentDialog from '../PaperConsentDialog.vue'

const { repos, notifyMock } = vi.hoisted(() => ({
  repos: {
    participants: { listPage: vi.fn() },
    consents: { recordPaper: vi.fn() },
    accessLogs: { logClientEvent: vi.fn().mockResolvedValue({ ok: true }) },
  },
  notifyMock: vi.fn(),
}))

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => ({ repos }),
  adminRepos: repos,
}))

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: notifyMock } }
})

const participantRecord = {
  id: 'u1',
  pilgrimage: 'p1',
  user: 'usr1',
  firstName: 'Jan',
  lastName: 'Kowalski',
  email: 'jan@example.com',
  phone: '+48 000 000 000',
  status: 'confirmed',
  consentProcessing: false,
  consentHealth: false,
  consentImage: false,
  updatedAt: '2026-02-02 10:00:00.000Z',
}

function mountDialog() {
  return mount(PaperConsentDialog, {
    props: { modelValue: true, pilgrimageId: 'p1' },
    attachTo: document.body,
    global: {
      plugins: [Quasar, i18n],
      components: { QBanner, QBtn, QCard, QCardActions, QCardSection, QDialog, QInput, QSelect },
    },
  })
}

const customInputInBody = (): Element | null =>
  document.body.querySelector('[data-testid="admin-consent-custom-type"]')

const saveButtonInBody = (): HTMLButtonElement => {
  const el = document.body.querySelector('[data-testid="admin-consent-save"]')
  if (!el) throw new Error('brak [data-testid="admin-consent-save"]')
  return el as HTMLButtonElement
}

describe('PaperConsentDialog - własny typ zgody', () => {
  beforeEach(() => {
    repos.participants.listPage.mockReset().mockResolvedValue({
      ok: true,
      data: { items: [participantRecord], totalItems: 1, totalPages: 1, page: 1, perPage: 500 },
    })
    repos.consents.recordPaper.mockReset().mockResolvedValue({ ok: true, data: participantRecord })
    repos.accessLogs.logClientEvent.mockClear()
    notifyMock.mockClear()
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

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

  it('wybór typu other pokazuje input własnej nazwy', async () => {
    const wrapper = mountDialog()
    await flushPromises()
    expect(customInputInBody()).toBeNull()

    const selects = wrapper.findAllComponents(QSelect)
    // [0] uczestnik, [1] typ zgody
    await selects[1]?.setValue('other')
    await flushPromises()

    expect(customInputInBody()).not.toBeNull()
  })

  it('zapis other wysyła przyciętą nazwę własną i relację uczestnika', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    const selects = wrapper.findAllComponents(QSelect)
    await selects[0]?.setValue('u1')
    await selects[1]?.setValue('other')
    await flushPromises()

    const inputs = wrapper.findAllComponents(QInput)
    // [0] własna nazwa (v-if przy other), [1] data, [2] wersja treści
    await inputs[0]?.setValue('  Zgoda na SMS ')
    await inputs[2]?.setValue('2026-10-11-v1')
    await flushPromises()
    expect(customInputInBody()).not.toBeNull()

    saveButtonInBody().click()
    await flushPromises()

    expect(repos.consents.recordPaper).toHaveBeenCalledWith(
      expect.objectContaining({ participantId: 'u1', type: 'other', customType: 'Zgoda na SMS' }),
    )
  })

  it('negatywny: other bez nazwy blokuje zapis', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    const selects = wrapper.findAllComponents(QSelect)
    await selects[0]?.setValue('u1')
    await selects[1]?.setValue('other')
    await flushPromises()

    expect(saveButtonInBody().disabled).toBe(true)
    saveButtonInBody().click()
    await flushPromises()
    expect(repos.consents.recordPaper).not.toHaveBeenCalled()
  })
})
