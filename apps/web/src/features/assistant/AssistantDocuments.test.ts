import { flushPromises, mount } from '@vue/test-utils'
import { QBtn, QCard, QCardActions, QCardSection, QDialog, Quasar } from 'quasar'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import type { AssistantDocument } from './documents'
import AssistantDocuments from './AssistantDocuments.vue'

const state = vi.hoisted(() => ({
  docs: [] as AssistantDocument[],
  imported: [] as string[],
  deleted: [] as string[],
  fail: '',
}))

vi.mock('./rag', () => ({
  importDocument: async (file: File) => {
    if (state.fail) throw new Error(state.fail)
    state.imported.push(file.name)
    const doc: AssistantDocument = {
      id: `id-${file.name}`,
      name: file.name,
      kind: 'text',
      addedAt: '2026-12-06T10:00:00.000Z',
      chunks: ['Msza o 9:00.'],
    }
    state.docs.push(doc)
    return doc
  },
  deleteDocument: async (id: string) => {
    state.deleted.push(id)
    state.docs = state.docs.filter((doc) => doc.id !== id)
  },
  retrieveContext: async () => '',
  searchDocuments: async () => [],
}))

vi.mock('./documents', () => ({ listDocuments: async () => state.docs }))

const mountDocs = () =>
  mount(AssistantDocuments, {
    global: {
      plugins: [Quasar, i18n],
      components: { QBtn, QCard, QCardActions, QCardSection, QDialog },
    },
  })

const pickFile = async (wrapper: ReturnType<typeof mountDocs>, name: string) => {
  const input = wrapper.get('[data-testid="assistant-docs-input"]')
  Object.defineProperty(input.element, 'files', {
    value: [new File(['Msza o 9:00.'], name, { type: 'text/plain' })],
    configurable: true,
  })
  await input.trigger('change')
  await flushPromises()
}

/** Treść okna dokumentów (QDialog teleportuje do body; bierzemy ostatnie otwarte). */
const sheet = (): string =>
  [...document.body.querySelectorAll('[data-testid="assistant-docs"]')].at(-1)?.textContent ?? ''

const openSheet = async (wrapper: ReturnType<typeof mountDocs>) => {
  await wrapper.get('[data-testid="assistant-docs-open"]').trigger('click')
  await flushPromises()
}

describe('AssistantDocuments (ADR-0064 pkt 4)', () => {
  beforeEach(() => {
    state.docs = []
    state.imported = []
    state.deleted = []
    state.fail = ''
  })

  it('bez dokumentów: mały przycisk z licznikiem otwiera okno z pustym stanem', async () => {
    const wrapper = mountDocs()
    await flushPromises()
    const open = wrapper.get('[data-testid="assistant-docs-open"]')
    expect(open.attributes('aria-label')).toBe('Moje dokumenty: 0')
    expect(open.text()).toBe('Moje dokumenty 0')
    await openSheet(wrapper)
    expect(sheet()).toContain('Dodaj PDF')
  })

  it('dodaje notatkę, odświeża listę i pokazuje liczbę fragmentów', async () => {
    const wrapper = mountDocs()
    await pickFile(wrapper, 'plan.txt')

    // Import spinaczem (okno zamknięte) otwiera okno z wynikiem.
    expect(state.imported).toEqual(['plan.txt'])
    expect(sheet()).toContain('plan.txt')
    expect(sheet()).toContain('Fragmenty: 1')
  })

  it('błąd ekstrakcji pokazuje powód zamiast dodawać dokument', async () => {
    state.fail = 'noText'
    const wrapper = mountDocs()
    await pickFile(wrapper, 'skan.pdf')

    expect(sheet()).toContain('warstwy tekstowej')
    expect(state.docs).toEqual([])
  })

  it('usunięcie wymaga potwierdzenia w oknie z nazwą dokumentu', async () => {
    state.docs = [
      { id: 'd1', name: 'plan.pdf', kind: 'pdf', addedAt: '2026-12-06T10:00:00.000Z', chunks: ['a'] },
    ]
    const wrapper = mountDocs()
    await flushPromises()
    await openSheet(wrapper)
    const remove = [
      ...document.body.querySelectorAll<HTMLElement>('[data-testid="assistant-doc-delete-d1"]'),
    ].at(-1)
    remove!.click()
    await flushPromises()

    const confirm = document.body.querySelector<HTMLElement>('[data-testid="assistant-doc-delete-confirm"]')
    expect(confirm).not.toBeNull()
    confirm!.click()
    await vi.waitFor(() => expect(state.deleted).toEqual(['d1']))
  })
})
