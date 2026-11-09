/**
 * File picker załączników (ADR-0038): QFile w dialogach dokumentów
 * i aktualności, walidacja typu/rozmiaru, wysyłka multipart.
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
import DocumentFormDialog from '../DocumentFormDialog.vue'
import NewsFormDialog from '../NewsFormDialog.vue'
import MediaLinksEditor, { attachmentError, firstFile } from '../MediaLinksEditor.vue'

const { createWithFile, updateWithFile, createDoc, updateDoc } = vi.hoisted(() => ({
  createWithFile: vi.fn(),
  updateWithFile: vi.fn(),
  createDoc: vi.fn(),
  updateDoc: vi.fn(),
}))
const { createNews, updateNews, createNewsFiles, updateNewsFiles } = vi.hoisted(() => ({
  createNews: vi.fn(),
  updateNews: vi.fn(),
  createNewsFiles: vi.fn(),
  updateNewsFiles: vi.fn(),
}))

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

vi.mock('@/stores/adminSession', () => {
  const repos = {
    documents: {
      create: createDoc,
      update: updateDoc,
      createWithFile,
      updateWithFile,
    },
    news: {
      create: createNews,
      update: updateNews,
      createWithFiles: createNewsFiles,
      updateWithFiles: updateNewsFiles,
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
      documents: {
        create: 'Dodaj dokument',
        edit: 'Edytuj dokument',
        name: 'Nazwa',
        description: 'Opis',
        fileUrl: 'Adres pliku',
        filePick: 'Wybierz plik',
        fileStored: 'Zapisany plik',
        fileTooBig: 'Plik za duży',
        fileBadType: 'Zły typ',
        fileClear: 'Usuń',
        fileExternalHint: '…albo link',
        published: 'Widoczny',
        saved: 'Zapisano',
      },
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
      common: {
        cancel: 'Anuluj',
        save: 'Zapisz',
        error: 'Błąd',
        targets: 'Pielgrzymki',
        targetsHint: 'Wybierz',
        edit: 'Edytuj',
      },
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

const okDoc = (overrides = {}) => ({
  ok: true as const,
  data: { id: 'd1', pilgrimage: 'p1', name: 'Regulamin', isPublished: false, ...overrides },
})
const okNews = (overrides = {}) => ({
  ok: true as const,
  data: {
    id: 'n1',
    pilgrimage: 'p1',
    title: 'Zbiórka',
    body: 'Treść',
    isPublished: false,
    ...overrides,
  },
})

afterEach(() => {
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

const pdfFile = (name = 'regulamin.pdf', size = 10): File =>
  new File([new Uint8Array(size)], name, { type: 'application/pdf' })
const jpgFile = (name = 'plakat.jpg', size = 10): File =>
  new File([new Uint8Array(size)], name, { type: 'image/jpeg' })

const saveButton = (wrapper: {
  findAllComponents: (c: unknown) => Array<{ text: () => string; trigger: (e: string) => Promise<void> }>
}) => {
  const buttons = wrapper.findAllComponents(QBtn)
  const save = buttons.find((button) => button.text().includes('Zapisz'))
  if (!save) throw new Error('brak przycisku Zapisz')
  return save
}

describe('attachmentError', () => {
  it('przepuszcza PDF/DOC i zdjęcia w limitach', () => {
    expect(attachmentError(pdfFile(), 'document')).toBeNull()
    expect(attachmentError(jpgFile(), 'image')).toBeNull()
  })

  it('odrzuca zły typ z kluczem i18n zakresu', () => {
    const exe = new File(['x'], 'program.exe', { type: 'application/x-msdownload' })
    expect(attachmentError(exe, 'document')).toBe('news.fileBadType')
    expect(attachmentError(exe, 'document', 'documents')).toBe('documents.fileBadType')
    expect(attachmentError(pdfFile(), 'image')).toBe('news.imageBadType')
  })

  it('odrzuca za duży plik', () => {
    const big = new File([new Uint8Array(21 * 1024 * 1024)], 'duzy.pdf', {
      type: 'application/pdf',
    })
    expect(attachmentError(big, 'document')).toBe('news.fileTooBig')
  })

  it('zdjęcie z pustym file.type przechodzi po rozszerzeniu (WebView)', () => {
    const noType = new File([new Uint8Array(10)], 'plakat.jpg', { type: '' })
    expect(noType.type).toBe('')
    expect(attachmentError(noType, 'image')).toBeNull()
  })

  it('zdjęcie z pustym file.type i złym rozszerzeniem odpada', () => {
    const noType = new File(['x'], 'program.exe', { type: '' })
    expect(attachmentError(noType, 'image')).toBe('news.imageBadType')
  })

  it('firstFile bierze pierwszy plik z tablicy', () => {
    const file = pdfFile()
    expect(firstFile([file])).toBe(file)
    expect(firstFile(file)).toBe(file)
    expect(firstFile(null)).toBeNull()
  })
})

describe('MediaLinksEditor', () => {
  it('renderuje dwa pickery i pokazuje zapisane nazwy', () => {
    const wrapper = mount(MediaLinksEditor, {
      props: {
        modelValue: {},
        existingImage: 'plakat.jpg',
        existingFile: 'regulamin.pdf',
      },
      global: { plugins: [Quasar, i18n], components: quasarComponents },
    })

    expect(wrapper.findAllComponents(QFile)).toHaveLength(2)
    expect(wrapper.text()).toContain('plakat.jpg')
    expect(wrapper.text()).toContain('regulamin.pdf')
    wrapper.unmount()
  })
})

describe('DocumentFormDialog', () => {
  const mountDialog = () =>
    mount(DocumentFormDialog, {
      props: { modelValue: true, pilgrimageId: 'p1', document: null },
      global: { plugins: [Quasar, i18n], components: quasarComponents },
      attachTo: document.body,
    })

  it('bez pliku zapisuje JSON-owo (stara ścieżka działa)', async () => {
    createDoc.mockResolvedValue(okDoc())
    const wrapper = mountDialog()
    await flushPromises()

    await wrapper.findAllComponents(QInput)[0]?.setValue('Regulamin')
    await saveButton(wrapper).trigger('click')
    await flushPromises()

    expect(createDoc).toHaveBeenCalledTimes(1)
    expect(createWithFile).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('z wybranym plikiem woła createWithFile z Blobem', async () => {
    createWithFile.mockResolvedValue(okDoc({ file: 'regulamin.pdf' }))
    const wrapper = mountDialog()
    await flushPromises()

    await wrapper.findAllComponents(QInput)[0]?.setValue('Regulamin')
    wrapper.findComponent(QFile).vm.$emit('update:model-value', pdfFile())
    await flushPromises()
    await saveButton(wrapper).trigger('click')
    await flushPromises()

    expect(createWithFile).toHaveBeenCalledTimes(1)
    const [input, file] = createWithFile.mock.calls[0] as [Record<string, unknown>, File]
    expect(input.name).toBe('Regulamin')
    expect(file).toBeInstanceOf(File)
    expect(file.name).toBe('regulamin.pdf')
    expect(createDoc).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('niepoprawny plik pokazuje błąd i nie wysyła', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    await wrapper.findAllComponents(QInput)[0]?.setValue('Regulamin')
    wrapper
      .findComponent(QFile)
      .vm.$emit('update:model-value', new File(['x'], 'program.exe', { type: 'application/x-msdownload' }))
    await flushPromises()

    expect(document.body.textContent).toContain('Zły typ')
    await saveButton(wrapper).trigger('click')
    await flushPromises()

    expect(createWithFile).not.toHaveBeenCalled()
    expect(createDoc).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('odchudzony: brak pola fileUrl, hintu zewnętrznego i kolejności w DOM', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    const text = document.body.textContent ?? ''
    expect(text, 'hint zewnętrzny nadal w DOM').not.toContain('…albo link')
    expect(text, 'etykieta Adres pliku nadal w DOM').not.toContain('Adres pliku')
    const labels = wrapper.findAllComponents(QInput).map((i) => String(i.props('label') ?? ''))
    expect(labels, `nieoczekiwane inputy: ${labels.join(', ')}`).toEqual(['Nazwa', 'Opis'])
    wrapper.unmount()
  })

  it('odchudzony: payload bez fileUrl i sortOrder', async () => {
    createDoc.mockResolvedValue(okDoc())
    const wrapper = mountDialog()
    await flushPromises()

    await wrapper.findAllComponents(QInput)[0]?.setValue('Regulamin')
    await saveButton(wrapper).trigger('click')
    await flushPromises()

    expect(createDoc).toHaveBeenCalledTimes(1)
    const payload = createDoc.mock.calls[0]?.[0] as Record<string, unknown>
    expect(payload.fileUrl, 'payload zawiera fileUrl').toBeUndefined()
    expect(payload.sortOrder, 'payload zawiera sortOrder').toBeUndefined()
    expect(payload.name).toBe('Regulamin')
    wrapper.unmount()
  })

  it('odchudzony negatywny: pusta nazwa blokuje zapis', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    await saveButton(wrapper).trigger('click')
    await flushPromises()

    expect(createDoc).not.toHaveBeenCalled()
    expect(createWithFile).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})

describe('NewsFormDialog', () => {
  const mountDialog = () =>
    mount(NewsFormDialog, {
      props: { modelValue: true, pilgrimageId: 'p1', news: null },
      global: { plugins: [Quasar, i18n], components: quasarComponents },
      attachTo: document.body,
    })

  it('z plikami woła createWithFiles, bez plików zwykły create', async () => {
    createNewsFiles.mockResolvedValue(okNews({ image: 'plakat.jpg' }))
    createNews.mockResolvedValue(okNews())
    const wrapper = mountDialog()
    await flushPromises()

    const inputs = wrapper.findAllComponents(QInput)
    await inputs[0]?.setValue('Zbiórka')
    await inputs[1]?.setValue('Zbiórka o 8:00 przed kościołem.')
    const media = wrapper.findComponent(MediaLinksEditor)
    const pickers = media.findAllComponents(QFile)
    expect(pickers).toHaveLength(2)
    pickers[0]?.vm.$emit('update:model-value', jpgFile())
    await flushPromises()
    await saveButton(wrapper).trigger('click')
    await flushPromises()

    expect(createNewsFiles).toHaveBeenCalledTimes(1)
    const [input, files] = createNewsFiles.mock.calls[0] as [Record<string, unknown>, Record<string, File>]
    expect(input.title).toBe('Zbiórka')
    expect(files.image).toBeInstanceOf(File)
    expect(createNews).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
