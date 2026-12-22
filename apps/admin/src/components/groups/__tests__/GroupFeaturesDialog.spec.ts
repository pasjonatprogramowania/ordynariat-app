/**
 * GroupFeaturesDialog (ADR-0093, #471): przełączniki funkcji per grupa.
 * Render listy APP_FEATURE_IDS, toggle, zapis z expectedUpdatedAt, błąd → Notify + reload.
 */
import { flushPromises, mount } from '@vue/test-utils'
import {
  Notify,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QCheckbox,
  QDialog,
  QExpansionItem,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
  QToggle,
  Quasar,
} from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Group } from '@ordynariat/shared'
import GroupFeaturesDialog from '../GroupFeaturesDialog.vue'

const {
  updateDisabledFeatures,
  listLinks,
  updateLink,
  listCategories,
  updateCategory,
  listNews,
  updateNews,
  listDays,
  updateDay,
  contextAvailable,
} = vi.hoisted(() => ({
  updateDisabledFeatures: vi.fn(),
  listLinks: vi.fn(),
  updateLink: vi.fn(),
  listCategories: vi.fn(),
  updateCategory: vi.fn(),
  listNews: vi.fn(),
  updateNews: vi.fn(),
  listDays: vi.fn(),
  updateDay: vi.fn(),
  contextAvailable: [{ id: 'p1', name: 'Pielgrzymka A', chatDisabled: false }],
}))

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

vi.mock('@/stores/adminSession', () => ({
  adminRepos: {
    groups: { updateDisabledFeatures },
    driveLinks: { list: listLinks, update: updateLink },
    recordings: { listCategories: listCategories, updateCategory: updateCategory },
    news: { listPage: listNews, update: updateNews },
    planDays: { list: listDays, update: updateDay },
  },
}))

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => ({
    available: contextAvailable,
    active: contextAvailable[0],
  }),
}))

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  messages: {
    pl: {
      groupFeatures: {
        title: 'Funkcje: {name}',
        hint: 'Wyłączone zakładki znikną z aplikacji tej grupy.',
        saved: 'Zapisano funkcje grupy.',
        saveFailed: 'Nie udało się zapisać.',
        dataSaveFailed: 'Nie udało się zapisać {count} pozycji.',
        noItems: 'Brak pozycji.',
        chatDisabledByPilgrimage: 'Czat wyłączony dla całej pielgrzymki',
        features: {
          msza: 'Msza na żywo',
          chat: 'Czat',
          nagrania: 'Nagrania',
          dysk: 'Dysk',
          dokumenty: 'Dokumenty',
          aktualnosci: 'Aktualności',
          plan: 'Plan',
        },
      },
      common: { cancel: 'Anuluj', save: 'Zapisz' },
    },
  },
})

const group: Group = {
  id: 'g1',
  pilgrimage: 'p1',
  name: 'Grupa A',
  disabledFeatures: ['msza'],
  updatedAt: '2026-12-14 10:00:00.000Z',
}

// q-expansion-item animuje przez el.animate(); happy-dom odrzuca `finished` anulowanej
// animacji (AbortError) przy odmontowaniu, co Vitest liczy jako nieobsłużony błąd.
const nativeAnimate = Element.prototype.animate
beforeAll(() => {
  Element.prototype.animate = function (this: Element, ...args: Parameters<Element['animate']>) {
    const animation = nativeAnimate.apply(this, args)
    animation.finished.catch(() => undefined)
    return animation
  }
})
afterAll(() => {
  Element.prototype.animate = nativeAnimate
})

const mountDialog = (dialogGroup: Group = group) =>
  mount(GroupFeaturesDialog, {
    props: { modelValue: true, group: dialogGroup, pilgrimageId: 'p1' },
    global: {
      plugins: [Quasar, i18n],
      components: {
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QCheckbox,
        QDialog,
        QExpansionItem,
        QItem,
        QItemLabel,
        QItemSection,
        QList,
        QToggle,
      },
    },
    attachTo: document.body,
  })

const toggle = (id: string): HTMLElement => {
  const el = document.body.querySelector(`[data-testid="admin-group-feature-${id}"]`)
  if (!el) throw new Error(`brak przełącznika ${id}`)
  return el as HTMLElement
}

const save = (): HTMLElement => {
  const el = document.body.querySelector('[data-testid="admin-group-features-save"]')
  if (!el) throw new Error('brak przycisku Zapisz')
  return el as HTMLElement
}

beforeEach(() => {
  listLinks.mockResolvedValue({ ok: true, data: [] })
  listCategories.mockResolvedValue({ ok: true, data: [] })
  listNews.mockResolvedValue({ ok: true, data: { items: [], totalItems: 0 } })
  listDays.mockResolvedValue({ ok: true, data: [] })
})

afterEach(() => {
  document.body.innerHTML = ''
  contextAvailable[0]!.chatDisabled = false
  vi.clearAllMocks()
})

describe('GroupFeaturesDialog', () => {
  it('pokazuje przełącznik dla każdej funkcji; wyłączona funkcja ma przełącznik wyłączony', async () => {
    mountDialog()
    await flushPromises()

    for (const id of ['msza', 'chat', 'nagrania', 'dysk', 'dokumenty']) {
      expect(toggle(id)).toBeTruthy()
    }
    expect(toggle('msza').getAttribute('aria-checked')).toBe('false')
    expect(toggle('chat').getAttribute('aria-checked')).toBe('true')
    expect(document.body.querySelector('[data-testid="admin-group-feature-plan"]')).toBeNull()
  })

  it('zapisuje wyłączone funkcje z wersją rekordu i zamyka dialog', async () => {
    updateDisabledFeatures.mockResolvedValue({ ok: true, data: { ...group, disabledFeatures: ['chat'] } })
    const wrapper = mountDialog()
    await flushPromises()

    toggle('chat').click()
    toggle('msza').click()
    await flushPromises()
    save().click()
    await flushPromises()

    expect(updateDisabledFeatures).toHaveBeenCalledWith('g1', ['chat'], '2026-12-14 10:00:00.000Z')
    expect(Notify.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'positive' }))
    expect(wrapper.emitted('saved')).toHaveLength(1)
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([false])
  })

  it('błąd zapisu: komunikat, przeładowanie listy, dialog zostaje otwarty', async () => {
    updateDisabledFeatures.mockResolvedValue({ ok: false, error: { code: 'conflict', message: 'x' } })
    const wrapper = mountDialog()
    await flushPromises()

    toggle('chat').click()
    await flushPromises()
    save().click()
    await flushPromises()

    expect(Notify.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'negative' }))
    expect(wrapper.emitted('saved')).toHaveLength(1)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })
  it('przy wyłączonym czacie pielgrzymki blokuje przełącznik czatu i zachowuje flagę grupy', async () => {
    contextAvailable[0]!.chatDisabled = true
    updateDisabledFeatures.mockResolvedValue({ ok: true, data: group })
    const wrapper = mountDialog({ ...group, disabledFeatures: ['msza', 'chat'] })
    await flushPromises()

    expect(toggle('chat').className).toContain('disabled')
    expect(document.body.textContent ?? '').toContain('Czat wyłączony dla całej pielgrzymki')

    // Klik w zablokowany przełącznik nic nie zmienia - własna flaga grupy zostaje.
    toggle('chat').click()
    await flushPromises()
    save().click()
    await flushPromises()

    expect(updateDisabledFeatures).toHaveBeenCalledWith('g1', ['msza', 'chat'], '2026-12-14 10:00:00.000Z')
    wrapper.unmount()
  })

  it('przypisuje grupę do pozycji danych i zapisuje z wersją rekordu', async () => {
    updateDisabledFeatures.mockResolvedValue({ ok: true, data: group })
    listLinks.mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'link1',
          pilgrimage: 'p1',
          description: 'Zdjęcia',
          url: 'https://example.com/a',
          groups: [],
          updatedAt: '2026-12-14 11:00:00.000Z',
        },
      ],
    })
    updateLink.mockResolvedValue({ ok: true, data: {} })
    const wrapper = mountDialog()
    await flushPromises()

    const header = wrapper.findAllComponents(QExpansionItem)[0]!
    await header.find('.q-item').trigger('click')
    await flushPromises()
    const checkbox = document.body.querySelector('[data-testid="admin-group-data-dysk-link1"]')
    expect(checkbox).toBeTruthy()
    ;(checkbox as HTMLElement).click()
    await flushPromises()
    save().click()
    await flushPromises()

    expect(updateLink).toHaveBeenCalledWith(
      'link1',
      { groups: ['g1'] },
      { expectedUpdatedAt: '2026-12-14 11:00:00.000Z' },
    )
  })
})
