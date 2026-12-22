/**
 * Odchudzony dialog pielgrzymki: w DOM nie ma pól contactEmail,
 * privacyPolicyUrl ani icalToken, a payload zapisu nie zawiera usuniętych pól.
 * Sekcja dataPolicy (collectPesel/retentionMonths) usunięta z GUI -
 * schemat zod dokleja defaulty (false/0), edycja zachowuje wartości rekordu.
 */
import { flushPromises, mount } from '@vue/test-utils'
import {
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QDialog,
  QInput,
  QSelect,
  QSeparator,
  Quasar,
  QToggle,
} from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Pilgrimage } from '@ordynariat/shared'
import PilgrimageFormDialog from '../PilgrimageFormDialog.vue'

const { create, update } = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
}))

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => ({ repos: { pilgrimages: { create, update } } }),
  adminRepos: { pilgrimages: { create, update } },
}))

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  messages: { pl: {} },
})

const quasarComponents = {
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QDialog,
  QInput,
  QSelect,
  QSeparator,
  QToggle,
}

const mountDialog = (pilgrimage: Pilgrimage | null = null) =>
  mount(PilgrimageFormDialog, {
    props: { modelValue: true, pilgrimage, takenSlugs: [] },
    global: { plugins: [Quasar, i18n], components: quasarComponents },
    attachTo: document.body,
  })

const fillRequired = async (wrapper: ReturnType<typeof mount>) => {
  const inputs = wrapper.findAllComponents(QInput)
  const byLabel = (key: string) => {
    const found = inputs.find((i) => String(i.props('label') ?? '').includes(key))
    if (!found) throw new Error(`brak inputu z etykietą ${key}`)
    return found
  }
  await byLabel('pilgrimages.name').setValue('Pielgrzymka Testowa')
  await byLabel('pilgrimages.slug').setValue('pielgrzymka-testowa')
  await byLabel('pilgrimages.startDate').setValue('2026-08-01')
  await byLabel('pilgrimages.endDate').setValue('2026-08-15')
}

const clickSave = async (wrapper: ReturnType<typeof mount>) => {
  const buttons = wrapper.findAllComponents(QBtn)
  const save = buttons.find((b) => String(b.props('label') ?? '').includes('common.save'))
  if (!save) throw new Error('brak przycisku Zapisz')
  await save.trigger('click')
  await flushPromises()
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

describe('PilgrimageFormDialog - emisja zamknięcia', () => {
  it('anulowanie emituje update:modelValue z false', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    const cancel = Array.from(document.body.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('common.cancel'),
    )
    if (!cancel) throw new Error('brak przycisku anulowania')
    cancel.click()
    await flushPromises()

    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    wrapper.unmount()
  })
})

describe('PilgrimageFormDialog - odchudzenie', () => {
  it('DOM nie zawiera usuniętych pól ani sekcji dataPolicy', async () => {
    const wrapper = mountDialog()
    await flushPromises()
    const text = document.body.textContent ?? ''
    for (const key of ['contactEmail', 'privacyPolicyUrl', 'icalToken']) {
      expect(text, `nieoczekiwany klucz ${key} w DOM`).not.toContain(key)
    }
    // Sekcja dataPolicy usunięta z GUI - defaulty dokleja schemat zod.
    expect(
      document.body.querySelector('[data-testid="admin-pilgrimage-data-policy"]'),
      'sekcja dataPolicy powinna zniknąć z DOM',
    ).toBeNull()
    for (const key of ['collectPesel', 'retentionMonths']) {
      expect(text, `nieoczekiwany klucz ${key} w DOM`).not.toContain(key)
    }
    expect(text, 'sekcja dataPolicy powinna zniknąć').not.toContain('dataPolicy')
    // Zachowane pola nadal są: nazwa, slug, daty, osoba i telefon.
    for (const key of ['pilgrimages.name', 'pilgrimages.contactPhone']) {
      expect(text, `brak zachowanego pola ${key}`).toContain(key)
    }
    wrapper.unmount()
  })

  it('payload create zawiera defaulty collectPesel/retentionMonths ze schematu', async () => {
    create.mockResolvedValue({ ok: true, data: { id: 'p1' } })
    const wrapper = mountDialog()
    await flushPromises()
    await fillRequired(wrapper)
    await clickSave(wrapper)
    await flushPromises()

    expect(create).toHaveBeenCalledTimes(1)
    const payload = create.mock.calls[0]?.[0] as Record<string, unknown>
    expect(payload.contactEmail, 'payload zawiera contactEmail').toBeUndefined()
    expect(payload.privacyPolicyUrl, 'payload zawiera privacyPolicyUrl').toBeUndefined()
    expect(payload.name).toBe('Pielgrzymka Testowa')
    // Defaulty ze schematu (false/0 - bez przesunięcia czystki) dla nowych rekordów.
    expect(payload.collectPesel).toBe(false)
    expect(payload.retentionMonths).toBe(0)
    wrapper.unmount()
  })

  it('edycja istniejącej (collectPesel=true) nie resetuje wartości', async () => {
    update.mockResolvedValue({ ok: true, data: { id: 'p1' } })
    const existing = {
      id: 'p1',
      name: 'Pielgrzymka Testowa',
      slug: 'pielgrzymka-testowa',
      edition: 1,
      startDate: '2026-08-01',
      endDate: '2026-08-15',
      status: 'draft',
      enrollmentOpen: false,
      collectPesel: true,
      chatDisabled: false,
      retentionMonths: 24,
    } as Pilgrimage
    // Dialog ładuje rekord w watch(modelValue): montuj zamknięty, potem otwórz.
    const wrapper = mount(PilgrimageFormDialog, {
      props: { modelValue: false, pilgrimage: existing, takenSlugs: [] },
      global: { plugins: [Quasar, i18n], components: quasarComponents },
      attachTo: document.body,
    })
    await wrapper.setProps({ modelValue: true })
    await flushPromises()
    await clickSave(wrapper)
    await flushPromises()

    expect(update).toHaveBeenCalledTimes(1)
    const payload = update.mock.calls[0]?.[1] as Record<string, unknown>
    expect(payload.collectPesel, 'edycja zresetowała collectPesel').toBe(true)
    expect(payload.retentionMonths, 'edycja zresetowała retentionMonths').toBe(24)
    wrapper.unmount()
  })

  it('negatywny: pusta nazwa blokuje zapis', async () => {
    const wrapper = mountDialog()
    await flushPromises()
    await clickSave(wrapper)
    await flushPromises()

    expect(create).not.toHaveBeenCalled()
    expect(document.body.textContent ?? '').toContain('validation.name')
    wrapper.unmount()
  })
})

describe('PilgrimageFormDialog - czat pielgrzymki (ADR-0117)', () => {
  const chatToggle = (): HTMLElement => {
    const el = document.body.querySelector('[data-testid="pilgrimage-chat-toggle"]')
    if (!el) throw new Error('brak przełącznika czatu')
    return el as HTMLElement
  }

  it('tworzenie: przełącznik domyślnie włączony, payload chatDisabled=false', async () => {
    create.mockResolvedValue({ ok: true, data: { id: 'p1' } })
    const wrapper = mountDialog()
    await flushPromises()

    expect(chatToggle().getAttribute('aria-checked')).toBe('true')
    expect(document.body.textContent ?? '').toContain('pilgrimages.chatHint')

    await fillRequired(wrapper)
    await clickSave(wrapper)
    await flushPromises()

    expect(create).toHaveBeenCalledTimes(1)
    expect((create.mock.calls[0]?.[0] as Record<string, unknown>).chatDisabled).toBe(false)
    wrapper.unmount()
  })

  it('tworzenie: wyłączenie czatu wysyła chatDisabled=true', async () => {
    create.mockResolvedValue({ ok: true, data: { id: 'p1' } })
    const wrapper = mountDialog()
    await flushPromises()
    chatToggle().click()
    await flushPromises()
    expect(chatToggle().getAttribute('aria-checked')).toBe('false')

    await fillRequired(wrapper)
    await clickSave(wrapper)
    await flushPromises()

    expect((create.mock.calls[0]?.[0] as Record<string, unknown>).chatDisabled).toBe(true)
    wrapper.unmount()
  })

  it('edycja: zachowuje zapisane chatDisabled=true', async () => {
    update.mockResolvedValue({ ok: true, data: { id: 'p1' } })
    const existing = {
      id: 'p1',
      name: 'Pielgrzymka Testowa',
      slug: 'pielgrzymka-testowa',
      edition: 1,
      startDate: '2026-08-01',
      endDate: '2026-08-15',
      status: 'draft',
      enrollmentOpen: false,
      collectPesel: false,
      chatDisabled: true,
      retentionMonths: 12,
    } as Pilgrimage
    const wrapper = mount(PilgrimageFormDialog, {
      props: { modelValue: false, pilgrimage: existing, takenSlugs: [] },
      global: { plugins: [Quasar, i18n], components: quasarComponents },
      attachTo: document.body,
    })
    await wrapper.setProps({ modelValue: true })
    await flushPromises()

    expect(chatToggle().getAttribute('aria-checked')).toBe('false')
    await clickSave(wrapper)
    await flushPromises()

    expect(update).toHaveBeenCalledTimes(1)
    expect((update.mock.calls[0]?.[1] as Record<string, unknown>).chatDisabled).toBe(true)
    wrapper.unmount()
  })
})
