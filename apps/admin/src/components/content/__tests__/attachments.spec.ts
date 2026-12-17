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
import EventFormDialog from '../EventFormDialog.vue'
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
const { createEvent, updateEvent, createEventFiles, updateEventFiles } = vi.hoisted(() => ({
  createEvent: vi.fn(),
  updateEvent: vi.fn(),
  createEventFiles: vi.fn(),
  updateEventFiles: vi.fn(),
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
    events: {
      create: createEvent,
      update: updateEvent,
      createWithFiles: createEventFiles,
      updateWithFiles: updateEventFiles,
    },
    mapPoints: {
      list: async () => ({ ok: true as const, data: [] }),
    },
    people: {
      list: async () => ({ ok: true as const, data: [] }),
    },
    // NewsFormDialog (#582) wczytuje grupy do wyboru odbiorców.
    groups: {
      list: async () => ({ ok: true as const, data: [] }),
    },
  }
  return {
    useAdminSessionStore: () => ({ repos }),
    adminRepos: repos,
    adminClient: {
      url: 'http://localhost:8090',
      ensureFileToken: async () => '',
    },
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
      plan: {
        imagePick: 'Zdjęcie wydarzenia',
        imageTooBig: 'Zdjęcie planu za duże',
        imageBadType: 'Zły typ zdjęcia planu',
        removeImage: 'Usuń zdjęcie',
        imageKeep: 'Zostaw zdjęcie',
        eventTypes: {
          departure: 'Wyjście',
          mass: 'Msza',
          meal: 'Posiłek',
          rest: 'Odpoczynek',
          prayer: 'Modlitwa',
          transport: 'Transport',
          other: 'Inne',
        },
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
  it('przepuszcza PDF/DOC/DOCX, obrazy (PNG/JPG/WEBP/GIF) i nagrania (MP3/WAV/MP4/WEBM) w dokumentach', () => {
    expect(attachmentError(pdfFile(), 'document')).toBeNull()
    expect(
      attachmentError(
        new File(['x'], 'instrukcja.docx', {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        }),
        'document',
        'documents',
      ),
    ).toBeNull()
    expect(
      attachmentError(
        new File(['x'], 'instrukcja.doc', { type: 'application/msword' }),
        'document',
        'documents',
      ),
    ).toBeNull()
    expect(attachmentError(jpgFile('mapa.jpg'), 'document', 'documents')).toBeNull()
    expect(
      attachmentError(new File(['x'], 'schemat.png', { type: 'image/png' }), 'document', 'documents'),
    ).toBeNull()
    expect(
      attachmentError(new File(['x'], 'plakat.webp', { type: 'image/webp' }), 'document', 'documents'),
    ).toBeNull()
    expect(
      attachmentError(new File(['x'], 'konferencja.mp3', { type: 'audio/mpeg' }), 'document', 'documents'),
    ).toBeNull()
    expect(
      attachmentError(new File(['x'], 'nagranie.wav', { type: 'audio/wav' }), 'document', 'documents'),
    ).toBeNull()
    expect(
      attachmentError(new File(['x'], 'instrukcja.mp4', { type: 'video/mp4' }), 'document', 'documents'),
    ).toBeNull()
    expect(attachmentError(jpgFile(), 'image')).toBeNull()
  })

  it('odrzuca pliki SVG (ochrona przed Stored XSS) w obrazach, aktualnościach i dokumentach', () => {
    const svgMime = new File(['<svg><script>alert(1)</script></svg>'], 'wektor.svg', {
      type: 'image/svg+xml',
    })
    const svgEmptyType = new File(['<svg/>'], 'ikona.svg', { type: '' })
    expect(attachmentError(svgMime, 'document', 'documents')).toBe('documents.fileBadType')
    expect(attachmentError(svgEmptyType, 'document', 'documents')).toBe('documents.fileBadType')
    expect(attachmentError(svgMime, 'document', 'news')).toBe('news.fileBadType')
    expect(attachmentError(svgMime, 'image', 'news')).toBe('news.imageBadType')
  })

  it('aktualności przyjmują dowolny format (poza SVG) i pilnują limitu 20 MB vs documents 50 MB', () => {
    const exe = new File(['x'], 'program.exe', { type: 'application/x-msdownload' })
    expect(attachmentError(exe, 'document')).toBeNull()
    expect(attachmentError(exe, 'document', 'documents')).toBe('documents.fileBadType')
    expect(attachmentError(pdfFile(), 'image')).toBe('news.imageBadType')

    const audio = new File(['x'], 'nagranie.mp3', { type: 'audio/mpeg' })
    expect(attachmentError(audio, 'document', 'news')).toBeNull()

    const overNewsLimit = new File(['x'], 'ogloszenie.pdf', { type: 'application/pdf' })
    Object.defineProperty(overNewsLimit, 'size', { value: 21 * 1024 * 1024 })
    expect(attachmentError(overNewsLimit, 'document', 'news')).toBe('news.fileTooBig')
    expect(attachmentError(overNewsLimit, 'document', 'documents')).toBeNull()
  })

  it('odrzuca za duży plik', () => {
    const big = new File([new Uint8Array(51 * 1024 * 1024)], 'duzy.pdf', {
      type: 'application/pdf',
    })
    expect(attachmentError(big, 'document')).toBe('news.fileTooBig')
    expect(attachmentError(big, 'document', 'documents')).toBe('documents.fileTooBig')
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

  it('zdjęcie planu ma własne komunikaty i limit 5 MB (ADR-0102)', () => {
    const svg = new File(['<svg/>'], 'wektor.svg', { type: 'image/svg+xml' })
    expect(attachmentError(svg, 'image', 'plan')).toBe('plan.imageBadType')
    const big = new File(['x'], 'duze.jpg', { type: 'image/jpeg' })
    Object.defineProperty(big, 'size', { value: 6 * 1024 * 1024 })
    expect(attachmentError(big, 'image', 'plan')).toBe('plan.imageTooBig')
    expect(attachmentError(jpgFile(), 'image', 'plan')).toBeNull()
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

  it('obsługuje pole linku (fileUrl) obok wyboru pliku (docx, png, jpg, nagrania)', async () => {
    createDoc.mockResolvedValue(okDoc({ fileUrl: 'https://example.org/materialy' }))
    const wrapper = mountDialog()
    await flushPromises()

    const labels = wrapper.findAllComponents(QInput).map((i) => String(i.props('label') ?? ''))
    expect(labels).toEqual(['Nazwa', 'Opis', 'Adres pliku'])

    await wrapper.findAllComponents(QInput)[0]?.setValue('Materiały zewnętrzne')
    await wrapper.findAllComponents(QInput)[2]?.setValue('https://example.org/materialy')
    await saveButton(wrapper).trigger('click')
    await flushPromises()

    expect(createDoc).toHaveBeenCalledTimes(1)
    const payload = createDoc.mock.calls[0]?.[0] as Record<string, unknown>
    expect(payload.name).toBe('Materiały zewnętrzne')
    expect(payload.fileUrl).toBe('https://example.org/materialy')
    wrapper.unmount()
  })

  it('odchudzony: pusty link nie wysyła fileUrl ani sortOrder', async () => {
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

describe('EventFormDialog — zdjęcie wydarzenia (ADR-0102)', () => {
  const eventRecord = (overrides = {}) => ({
    id: 'e1',
    pilgrimage: 'p1',
    day: 'day1',
    slug: 'msza-poranna',
    title: 'Msza poranna',
    type: 'mass' as const,
    startsAt: '2026-08-15T06:00:00.000Z',
    ...overrides,
  })

  const mountDialog = async (event: ReturnType<typeof eventRecord> | null = null) => {
    const wrapper = mount(EventFormDialog, {
      props: { modelValue: false, pilgrimageId: 'p1', dayId: 'day1', dayDate: '2026-08-15', event },
      global: { plugins: [Quasar, i18n], components: quasarComponents },
      attachTo: document.body,
    })
    // Dialog w panelu jest zamontowany stale; otwarcie ustawia modelValue.
    await wrapper.setProps({ modelValue: true })
    await flushPromises()
    return wrapper
  }

  const fillRequired = async (wrapper: Awaited<ReturnType<typeof mountDialog>>) => {
    await wrapper.findAllComponents(QInput)[0]?.setValue('Msza poranna')
    const timeInput = wrapper.findAllComponents(QInput).find((input) => input.props('type') === 'time')
    await timeInput?.setValue('08:00')
  }

  it('tworzy wydarzenie ze zdjęciem przez createWithFiles', async () => {
    createEventFiles.mockResolvedValue({ ok: true, data: eventRecord({ image: 'zdjecie.webp' }) })
    const wrapper = await mountDialog()

    await fillRequired(wrapper)
    wrapper.findComponent(QFile).vm.$emit('update:model-value', jpgFile())
    await flushPromises()
    await saveButton(wrapper).trigger('click')
    await flushPromises()

    expect(createEventFiles).toHaveBeenCalledTimes(1)
    const [, files] = createEventFiles.mock.calls[0] as [Record<string, unknown>, Record<string, File>]
    expect(files.image).toBeInstanceOf(File)
    expect(createEvent).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('edycja bez nowego pliku nie kasuje zdjęcia (zwykły update)', async () => {
    updateEvent.mockResolvedValue({ ok: true, data: eventRecord({ image: 'stare.webp' }) })
    const wrapper = await mountDialog(eventRecord({ image: 'stare.webp' }))

    await saveButton(wrapper).trigger('click')
    await flushPromises()

    expect(updateEvent).toHaveBeenCalledTimes(1)
    expect(updateEventFiles).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('usunięcie zapisanego zdjęcia wysyła puste pole image', async () => {
    updateEventFiles.mockResolvedValue({ ok: true, data: eventRecord() })
    const wrapper = await mountDialog(eventRecord({ image: 'stare.webp' }))

    const remove = document.body.querySelector<HTMLElement>('[data-testid="admin-event-image-remove"]')
    expect(remove).not.toBeNull()
    remove?.click()
    await flushPromises()
    await saveButton(wrapper).trigger('click')
    await flushPromises()

    expect(updateEventFiles).toHaveBeenCalledTimes(1)
    const [id, payload] = updateEventFiles.mock.calls[0] as [string, Record<string, unknown>]
    expect(id).toBe('e1')
    expect(payload.image).toBe('')
    wrapper.unmount()
  })
})
