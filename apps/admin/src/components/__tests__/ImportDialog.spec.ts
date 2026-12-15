/**
 * Wspólny dialog importu CSV: QFile -> parse -> dry-run -> confirm -> raport.
 * QDialog teleportuje treść do body — montujemy z attachTo i szukamy po body.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { QBtn, QCard, QCardActions, QCardSection, QDialog, QFile, QMarkupTable, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ImportDialog from '../ImportDialog.vue'

vi.mock('@/utils/csvImport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/csvImport')>()
  return { ...actual, downloadTemplate: vi.fn() }
})
import { downloadTemplate } from '@/utils/csvImport'

const columns = [
  { key: 'name', label: 'Imię', required: true },
  { key: 'email', label: 'E-mail', required: true },
]

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  messages: {
    pl: {
      common: { cancel: 'Anuluj', close: 'Zamknij', import: 'Importuj' },
      import: {
        pickFile: 'Wybierz plik CSV',
        downloadTemplate: 'Pobierz wzór',
        title: 'Import danych',
        confirm: 'Importuj',
        row: 'Wiersz',
        resultOk: 'Zaimportowano {count}.',
        resultSkipped: 'Pominięto {count}.',
      },
    },
  },
})

const csvFile = (text: string): File => new File([text], 'dane.csv', { type: 'text/csv' })

function mountDialog(overrides = {}) {
  return mount(ImportDialog, {
    props: {
      modelValue: true,
      title: 'Import danych',
      templateFilename: 'wzor.csv',
      columns,
      exampleRow: ['Jan', 'j@example.com'],
      validateRow: (row: Record<string, string>) => (row.email ? null : 'Brak e-maila'),
      importRow: async () => ({ ok: true as const }),
      ...overrides,
    },
    attachTo: document.body,
    global: {
      plugins: [Quasar, i18n],
      components: { QBtn, QCard, QCardActions, QCardSection, QDialog, QFile, QMarkupTable },
    },
  })
}

const byTestId = (id: string): HTMLElement => {
  const el = document.body.querySelector(`[data-testid="${id}"]`)
  if (!el) throw new Error(`brak [data-testid="${id}"]`)
  return el as HTMLElement
}

const pickFile = async (wrapper: ReturnType<typeof mount>, text: string): Promise<void> => {
  wrapper.findComponent(QFile).vm.$emit('update:model-value', csvFile(text))
  await flushPromises()
}

describe('ImportDialog', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    vi.clearAllMocks()
  })

  it('dry-run: pokazuje wszystkie wiersze, 1 fail + reszta ok', async () => {
    const wrapper = mountDialog()
    await flushPromises()
    await pickFile(wrapper, 'Imię;E-mail\nJan;j@example.com\nZła;')
    await flushPromises()

    expect(document.body.querySelector('[data-testid="import-dryrun"]')).toBeTruthy()
    expect(byTestId('import-row-1').textContent).toContain('Jan')
    expect(byTestId('import-row-2').textContent).toContain('Brak e-maila')
    expect((byTestId('import-confirm') as HTMLButtonElement).disabled).toBe(false)
    wrapper.unmount()
  })

  it('nie importuje przed confirm, po confirm woła importRow tylko dla poprawnych', async () => {
    const importRow = vi.fn(async () => ({ ok: true as const }))
    const wrapper = mountDialog({ importRow })
    await flushPromises()
    await pickFile(wrapper, 'Imię;E-mail\nJan;j@example.com\nZła;')
    await flushPromises()

    expect(importRow).not.toHaveBeenCalled()

    byTestId('import-confirm').click()
    await flushPromises()

    expect(importRow).toHaveBeenCalledTimes(1)
    expect(importRow).toHaveBeenCalledWith({ name: 'Jan', email: 'j@example.com' })
    expect(byTestId('import-result').textContent).toContain('1')
    expect(wrapper.emitted('imported')).toEqual([[1]])
    wrapper.unmount()
  })

  it('raportuje liczby ok/skipped po imporcie', async () => {
    const importRow = vi
      .fn()
      .mockResolvedValueOnce({ ok: true as const })
      .mockResolvedValueOnce({ ok: false as const, error: 'duplikat' })
    const wrapper = mountDialog({
      validateRow: () => null,
      importRow,
    })
    await flushPromises()
    await pickFile(wrapper, 'Imię;E-mail\nA;a@example.com\nB;b@example.com')
    await flushPromises()

    byTestId('import-confirm').click()
    await flushPromises()

    const result = byTestId('import-result').textContent ?? ''
    expect(result).toContain('1')
    expect(wrapper.emitted('imported')).toEqual([[1]])
    wrapper.unmount()
  })

  it('confirm disabled gdy wszystkie wiersze błędne', async () => {
    const wrapper = mountDialog()
    await flushPromises()
    await pickFile(wrapper, 'Imię;E-mail\nZła;')
    await flushPromises()

    expect((byTestId('import-confirm') as HTMLButtonElement).disabled).toBe(true)
    wrapper.unmount()
  })

  it('pokazuje podpowiedzi formatów kolumn w popupie', async () => {
    const wrapper = mount(ImportDialog, {
      props: {
        modelValue: true,
        title: 'Import danych',
        templateFilename: 'wzor.csv',
        columns: [
          { key: 'name', label: 'Imię', required: true },
          { key: 'email', label: 'E-mail', required: true, format: 'e-mail' },
        ],
        exampleRow: ['Jan', 'j@example.com'],
        validateRow: () => null,
        importRow: async () => ({ ok: true as const }),
      },
      attachTo: document.body,
      global: {
        plugins: [Quasar, i18n],
        components: { QBtn, QCard, QCardActions, QCardSection, QDialog, QFile, QMarkupTable },
      },
    })
    await flushPromises()
    await pickFile(wrapper, 'Imię;E-mail\nJan;j@example.com')
    await flushPromises()

    expect(document.body.textContent).toContain('e-mail')
    wrapper.unmount()
  })

  it('zamknięcie przyciskiem Zamknij emituje update:modelValue z false (v-model)', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    byTestId('import-close').click()
    await flushPromises()

    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    wrapper.unmount()
  })

  it('przycisk wzoru pobiera template i nie rusza importu', async () => {
    const importRow = vi.fn(async () => ({ ok: true as const }))
    const wrapper = mountDialog({ importRow })
    await flushPromises()

    byTestId('import-template').click()

    expect(downloadTemplate).toHaveBeenCalledWith('wzor.csv', ['Imię', 'E-mail'], ['Jan', 'j@example.com'])
    expect(importRow).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
