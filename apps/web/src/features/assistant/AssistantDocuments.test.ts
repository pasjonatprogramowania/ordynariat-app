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

describe('AssistantDocuments (ADR-0064 pkt 4)', () => {
  beforeEach(() => {
    state.docs = []
    state.imported = []
    state.deleted = []
    state.fail = ''
  })

  it('bez dokumentów pokazuje pusty stan i licznik', () => {
    const wrapper = mountDocs()
    expect(wrapper.text()).toContain('Dodaj PDF')
    expect(wrapper.text()).toContain('0')
  })

  it('dodaje notatkę, odświeża listę i pokazuje liczbę fragmentów', async () => {
    const wrapper = mountDocs()
    await pickFile(wrapper, 'plan.txt')

    expect(state.imported).toEqual(['plan.txt'])
    expect(wrapper.text()).toContain('plan.txt')
    expect(wrapper.text()).toContain('Fragmenty: 1')
  })

  it('błąd ekstrakcji pokazuje powód zamiast dodawać dokument', async () => {
    state.fail = 'noText'
    const wrapper = mountDocs()
    await pickFile(wrapper, 'skan.pdf')

    expect(wrapper.text()).toContain('warstwy tekstowej')
    expect(state.docs).toEqual([])
  })

  it('usunięcie wymaga potwierdzenia w oknie z nazwą dokumentu', async () => {
    state.docs = [
      { id: 'd1', name: 'plan.pdf', kind: 'pdf', addedAt: '2026-12-06T10:00:00.000Z', chunks: ['a'] },
    ]
    const wrapper = mountDocs()
    await flushPromises()
    await wrapper.get('[data-testid="assistant-doc-delete-d1"]').trigger('click')

    const confirm = document.body.querySelector<HTMLElement>('[data-testid="assistant-doc-delete-confirm"]')
    expect(confirm).not.toBeNull()
    confirm!.click()
    await vi.waitFor(() => expect(state.deleted).toEqual(['d1']))
  })
})
