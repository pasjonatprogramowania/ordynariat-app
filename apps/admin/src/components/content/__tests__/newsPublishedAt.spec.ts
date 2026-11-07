/**
 * NewsFormDialog — `publishedAt` w formacie RRRR-MM-DD (jak `isoDate` w shared):
 * zła data blokuje zapis z błędem przy polu, dobra przechodzi do `create`.
 * Test na prawdziwym dialogu Quasara (teleport do body).
 */
import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi, afterEach } from 'vitest'
import {
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QDialog,
  QFile,
  QIcon,
  QInput,
  QSelect,
  Quasar,
  QToggle,
} from 'quasar'
import { createI18n } from 'vue-i18n'
import NewsFormDialog from '../NewsFormDialog.vue'

const { createNews } = vi.hoisted(() => ({ createNews: vi.fn() }))

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

vi.mock('@/stores/adminSession', () => {
  const repos = {
    news: {
      create: createNews,
      update: vi.fn(),
      createWithFiles: vi.fn(),
      updateWithFiles: vi.fn(),
    },
    people: {
      list: async () => ({ ok: true as const, data: [] }),
    },
  }
  return {
    useAdminSessionStore: () => ({ repos }),
    adminRepos: repos,
  }
})

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => ({
    available: [{ id: 'p1', name: 'Pielgrzymka' }],
    activeId: 'p1',
  }),
}))

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  messages: {
    pl: {
      news: {
        create: 'Nowe',
        edit: 'Edytuj',
        titleField: 'Tytuł',
        body: 'Treść',
        excerpt: 'Zajawka',
        published: 'Opublikowane',
        publishedAt: 'Data',
        author: 'Autor',
        authorName: 'Imię',
        authorRole: 'Rola',
        authorPhone: 'Telefon',
        saved: 'Zapisano',
        imagePick: 'Wybierz zdjęcie',
        filePick: 'Wybierz plik',
        storedFile: 'Zapisany',
        imageTooBig: 'Zdjęcie za duże',
        fileTooBig: 'Plik za duży',
        imageBadType: 'Zły typ zdjęcia',
        fileBadType: 'Zły typ pliku',
        fileClear: 'Usuń',
      },
      validation: {
        date: 'Podaj datę.',
        title: 'Podaj tytuł.',
        body: 'Treść nie może być pusta.',
      },
      common: { cancel: 'Anuluj', save: 'Zapisz', error: 'Błąd' },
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
  QFile,
  QIcon,
  QInput,
  QSelect,
  QToggle,
}

const mountDialog = () =>
  mount(NewsFormDialog, {
    props: { modelValue: true, pilgrimageId: 'p1', news: null },
    global: { plugins: [Quasar, i18n], components: quasarComponents },
    attachTo: document.body,
  })

const inputByLabel = (wrapper: ReturnType<typeof mount>, label: string) => {
  const found = wrapper.findAllComponents(QInput).find((input) => input.props('label') === label)
  if (!found) throw new Error(`brak pola "${label}" w formularzu`)
  return found
}

const fillTitleAndBody = async (wrapper: ReturnType<typeof mount>) => {
  await inputByLabel(wrapper, 'Tytuł').setValue('Zbiórka')
  await inputByLabel(wrapper, 'Treść').setValue('Zbiórka o 8:00 przed kościołem.')
}

const saveButton = (wrapper: ReturnType<typeof mount>) => {
  const buttons = wrapper.findAllComponents(QBtn)
  const save = buttons.find((button) => button.text().includes('Zapisz'))
  if (!save) throw new Error('brak przycisku Zapisz')
  return save
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

describe('NewsFormDialog — publishedAt', () => {
  it('zły format daty blokuje zapis i pokazuje błąd przy polu', async () => {
    const wrapper = mountDialog()
    await flushPromises()
    await fillTitleAndBody(wrapper)

    await inputByLabel(wrapper, 'Data').setValue('12-05-2026')
    await flushPromises()

    await saveButton(wrapper).trigger('click')
    await flushPromises()

    expect(createNews).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('Podaj datę.')
    wrapper.unmount()
  })

  it('data RRRR-MM-DD przechodzi i woła create', async () => {
    createNews.mockResolvedValue({
      ok: true as const,
      data: { id: 'n1', pilgrimage: 'p1', title: 'Zbiórka', body: 'Treść', isPublished: false },
    })
    const wrapper = mountDialog()
    await flushPromises()
    await fillTitleAndBody(wrapper)

    await inputByLabel(wrapper, 'Data').setValue('2026-05-12')
    await flushPromises()

    await saveButton(wrapper).trigger('click')
    await flushPromises()

    expect(createNews).toHaveBeenCalledTimes(1)
    expect(createNews.mock.calls[0]?.[0]).toMatchObject({ publishedAt: '2026-05-12' })
    wrapper.unmount()
  })
})
