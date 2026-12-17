/**
 * NewsFormDialog - uproszczony formularz ogłoszeń:
 * - brak inputów daty publikacji, flagi Opublikowane, zajawki, URL-i,
 *   kolejności i sekcji autora (pozostają pickery plików z dysku);
 * - przy TWORZENIU dialog ustawia `publishedAt` na teraz i `isPublished: true`,
 *   a autora pobiera z zalogowanego administratora;
 * - przy EDYCJI autor, data i flaga nie są nadpisywane.
 * Test na prawdziwym dialogu Quasara (teleport do body).
 */
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi, afterEach } from 'vitest'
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
  QOptionGroup,
  QSelect,
  Quasar,
} from 'quasar'
import { createI18n } from 'vue-i18n'
import type { NewsItem } from '@ordynariat/shared'
import NewsFormDialog from '../NewsFormDialog.vue'

const { createNews, updateNews, listGroups } = vi.hoisted(() => ({
  createNews: vi.fn(),
  updateNews: vi.fn(),
  listGroups: vi.fn(),
}))

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

vi.mock('@/stores/adminSession', () => {
  const repos = {
    news: {
      create: createNews,
      update: updateNews,
      createWithFiles: vi.fn(),
      updateWithFiles: vi.fn(),
    },
    groups: { list: listGroups },
  }
  return {
    useAdminSessionStore: () => ({
      user: { id: 'a1', email: 'admin@example.com', name: 'Anna Admin', role: 'admin' },
    }),
    adminRepos: repos,
  }
})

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
        saved: 'Zapisano',
        imagePick: 'Wybierz zdjęcie',
        filePick: 'Wybierz plik',
        storedFile: 'Zapisany',
        imageTooBig: 'Zdjęcie za duże',
        fileTooBig: 'Plik za duży',
        imageBadType: 'Zły typ zdjęcia',
        fileBadType: 'Zły typ pliku',
        fileClear: 'Usuń',
        audience: 'Odbiorcy',
        audienceAll: 'Cała pielgrzymka',
        audienceGroups: 'Wybrane grupy',
        groups: 'Grupy',
        groupsRequired: 'Wybierz grupę',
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
  QOptionGroup,
  QSelect,
}

const mountDialog = (news: NewsItem | null = null) =>
  mount(NewsFormDialog, {
    props: { modelValue: false, pilgrimageId: 'p1', news },
    global: { plugins: [Quasar, i18n], components: quasarComponents },
    attachTo: document.body,
  })

const openDialog = async (wrapper: ReturnType<typeof mountDialog>): Promise<void> => {
  await wrapper.setProps({ modelValue: true })
  await flushPromises()
}

const inputByLabel = (wrapper: ReturnType<typeof mountDialog>, label: string) => {
  const found = wrapper.findAllComponents(QInput).find((input) => input.props('label') === label)
  if (!found) throw new Error(`brak pola "${label}" w formularzu`)
  return found
}

const fillTitleAndBody = async (wrapper: ReturnType<typeof mountDialog>) => {
  await inputByLabel(wrapper, 'Tytuł').setValue('Zbiórka')
  await inputByLabel(wrapper, 'Treść').setValue('Zbiórka o 8:00 przed kościołem.')
}

const saveButton = (): HTMLElement => {
  const buttons = Array.from(document.body.querySelectorAll('button'))
  const save = buttons.find((button) => button.textContent?.includes('Zapisz'))
  if (!save) throw new Error('brak przycisku Zapisz')
  return save as HTMLElement
}

afterEach(() => {
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

describe('NewsFormDialog - uproszczony formularz', () => {
  beforeEach(() => {
    listGroups.mockResolvedValue({ ok: true, data: [] })
  })

  it('nie pokazuje usuniętych pól (data, publikacja, zajawka, sortowanie, autor)', async () => {
    createNews.mockResolvedValue({ ok: true as const, data: { id: 'n1' } })
    const wrapper = mountDialog()
    await openDialog(wrapper)

    const labels = wrapper.findAllComponents(QInput).map((input) => String(input.props('label')))
    expect(labels).toEqual(['Tytuł', 'Treść'])
    expect(document.body.textContent).not.toContain('Opublikowane')
    expect(document.body.textContent).not.toContain('Kolejność')
    expect(document.body.textContent).not.toContain('Zajawka')
    wrapper.unmount()
  })

  it('tworzenie ustawia publishedAt=now, isPublished=true i autora z sesji', async () => {
    createNews.mockResolvedValue({
      ok: true as const,
      data: { id: 'n1', pilgrimage: 'p1', title: 'Zbiórka', body: 'Treść', isPublished: true },
    })
    const wrapper = mountDialog()
    await openDialog(wrapper)
    await fillTitleAndBody(wrapper)

    saveButton().click()
    await flushPromises()

    expect(createNews).toHaveBeenCalledTimes(1)
    const payload = createNews.mock.calls[0]?.[0] as Record<string, unknown>
    expect(payload).toMatchObject({
      title: 'Zbiórka',
      body: 'Zbiórka o 8:00 przed kościołem.',
      isPublished: true,
      authorName: 'Anna Admin',
    })
    expect(typeof payload.publishedAt).toBe('string')
    expect(Number.isNaN(Date.parse(String(payload.publishedAt)))).toBe(false)
    wrapper.unmount()
  })

  it('edycja nie nadpisuje autora ani flagi publikacji', async () => {
    updateNews.mockResolvedValue({ ok: true as const, data: { id: 'n1' } })
    const wrapper = mountDialog({
      id: 'n1',
      pilgrimage: 'p1',
      title: 'Stary',
      body: 'Stara treść ogłoszenia.',
      isPublished: false,
      authorName: 'Poprzedni Autor',
      groups: [],
    })
    await openDialog(wrapper)
    await inputByLabel(wrapper, 'Tytuł').setValue('Nowy')

    saveButton().click()
    await flushPromises()

    expect(updateNews).toHaveBeenCalledTimes(1)
    const payload = updateNews.mock.calls[0]?.[1] as Record<string, unknown>
    expect(payload).toEqual({ title: 'Nowy', body: 'Stara treść ogłoszenia.', groups: [] })
    wrapper.unmount()
  })
  it('wybór grup: select tylko dla „Wybrane grupy”, edycja wysyła id grup', async () => {
    listGroups.mockResolvedValue({ ok: true, data: [{ id: 'g1', name: 'Grupa A' }] })
    updateNews.mockResolvedValue({ ok: true as const, data: { id: 'n1' } })
    const wrapper = mountDialog({
      id: 'n1',
      pilgrimage: 'p1',
      title: 'Tytuł',
      body: 'Treść ogłoszenia.',
      isPublished: false,
      groups: [],
    })
    await openDialog(wrapper)
    expect(wrapper.findComponent(QSelect).exists()).toBe(false)
    await wrapper.findComponent(QOptionGroup).setValue(false)
    await flushPromises()
    const select = wrapper.findComponent(QSelect)
    expect(select.exists()).toBe(true)
    await select.setValue(['g1'])
    saveButton().click()
    await flushPromises()
    expect(updateNews).toHaveBeenCalledTimes(1)
    expect(updateNews.mock.calls[0]?.[1]).toMatchObject({ groups: ['g1'] })
    wrapper.unmount()
  })
})
