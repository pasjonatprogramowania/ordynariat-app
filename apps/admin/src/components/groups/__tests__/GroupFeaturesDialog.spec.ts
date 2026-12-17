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
        features: {
          asystent: 'Asystent',
          msza: 'Msza na żywo',
          tlumacz: 'Tłumacz',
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

const mountDialog = () =>
  mount(GroupFeaturesDialog, {
    props: { modelValue: true, group, pilgrimageId: 'p1' },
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
  vi.clearAllMocks()
})

describe('GroupFeaturesDialog', () => {
  it('pokazuje przełącznik dla każdej funkcji; wyłączona funkcja ma przełącznik wyłączony', async () => {
    mountDialog()
    await flushPromises()

    for (const id of ['asystent', 'msza', 'tlumacz', 'chat', 'nagrania', 'dysk', 'dokumenty']) {
      expect(toggle(id)).toBeTruthy()
    }
    expect(toggle('msza').getAttribute('aria-checked')).toBe('false')
    expect(toggle('asystent').getAttribute('aria-checked')).toBe('true')
    expect(document.body.querySelector('[data-testid="admin-group-feature-plan"]')).toBeNull()
  })

  it('zapisuje wyłączone funkcje z wersją rekordu i zamyka dialog', async () => {
    updateDisabledFeatures.mockResolvedValue({ ok: true, data: { ...group, disabledFeatures: ['asystent'] } })
    const wrapper = mountDialog()
    await flushPromises()

    toggle('asystent').click()
    toggle('msza').click()
    await flushPromises()
    save().click()
    await flushPromises()

    expect(updateDisabledFeatures).toHaveBeenCalledWith('g1', ['asystent'], '2026-12-14 10:00:00.000Z')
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
