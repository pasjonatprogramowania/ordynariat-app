/**
 * Dialogi formularzy treści: brak bramki proweniencji w modlitwach,
 * QSelect kategorii/podtytułu oraz widoczne akcje Zapisz/Anuluj w pieśniach.
 * Test na prawdziwych dialogach Quasara (teleport do body).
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
  Quasar,
  QToggle,
} from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'
import PrayerFormDialog from '../PrayerFormDialog.vue'
import SongFormDialog from '../SongFormDialog.vue'

vi.mock('@/stores/adminSession', () => {
  const repos = {
    prayers: {
      categories: async () => ({ ok: true as const, data: ['Poranne'] }),
      list: async () => ({
        ok: true as const,
        data: [{ subtitle: 'Na rozpoczęcie dnia' }],
      }),
      create: async () => ({ ok: true as const, data: null }),
      update: async () => ({ ok: true as const, data: null }),
    },
    songs: {
      categories: async () => ({ ok: true as const, data: ['Maryjne'] }),
      list: async () => ({ ok: true as const, data: [] }),
      create: async () => ({ ok: true as const, data: null }),
      update: async () => ({ ok: true as const, data: null }),
    },
  }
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
      prayers: {
        category: 'Kategoria',
        subtitle: 'Podtytuł',
        provenanceLocked: 'ZABLOKOWANE',
      },
      songs: {
        category: 'Kategoria',
        provenanceLocked: 'ZABLOKOWANE',
      },
      common: { cancel: 'Anuluj', save: 'Zapisz' },
    },
  },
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
  QToggle,
}

const mountPrayerDialog = () =>
  mount(PrayerFormDialog, {
    props: { modelValue: true, pilgrimageId: 'p1', prayer: null },
    global: { plugins: [Quasar, i18n], components: quasarComponents },
    attachTo: document.body,
  })

const mountSongDialog = () =>
  mount(SongFormDialog, {
    props: { modelValue: true, pilgrimageId: 'p1', song: null },
    global: { plugins: [Quasar, i18n], components: quasarComponents },
    attachTo: document.body,
  })

afterEach(() => {
  document.body.innerHTML = ''
})

describe('PrayerFormDialog', () => {
  it('nie pokazuje przełącznika Status ani komunikatu o proweniencji', async () => {
    const wrapper = mountPrayerDialog()
    await flushPromises()

    expect(document.body.querySelector('.q-dialog')).not.toBeNull()
    expect(document.body.querySelector('.q-toggle')).toBeNull()
    expect(document.body.textContent).not.toContain('ZABLOKOWANE')
    expect(document.body.textContent).not.toContain('Publikacja wymaga')
    wrapper.unmount()
  })

  it('kategoria i podtytuł to QSelect z istniejącymi wartościami i wpisem własnym', async () => {
    const wrapper = mountPrayerDialog()
    await flushPromises()

    const selects = wrapper.findAllComponents(QSelect)
    expect(selects).toHaveLength(2)
    for (const select of selects) {
      expect(select.props('newValueMode')).toBe('add-unique')
      expect(select.props('useInput')).toBe(true)
    }
    expect(selects[0]?.props('options')).toContain('Poranne')
    expect(selects[1]?.props('options')).toContain('Na rozpoczęcie dnia')
    wrapper.unmount()
  })
})

describe('SongFormDialog', () => {
  it('kategoria to QSelect, a akcje Zapisz/Anuluj są widoczne i sticky', async () => {
    const wrapper = mountSongDialog()
    await flushPromises()

    const selects = wrapper.findAllComponents(QSelect)
    expect(selects).toHaveLength(1)
    expect(selects[0]?.props('newValueMode')).toBe('add-unique')
    expect(selects[0]?.props('options')).toContain('Maryjne')

    const actions = document.body.querySelector('.admin-dialog-actions')
    expect(actions).not.toBeNull()
    expect(actions?.textContent).toContain('Anuluj')
    expect(actions?.textContent).toContain('Zapisz')
    expect(document.body.querySelector('.admin-dialog-card')).not.toBeNull()
    expect(document.body.querySelector('.admin-dialog-body')).not.toBeNull()
    wrapper.unmount()
  })
})
