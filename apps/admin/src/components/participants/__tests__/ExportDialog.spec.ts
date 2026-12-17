/** ExportDialog: anulowanie zamyka dialog; eksport zawiera minimalną kolumnę zgód (ADR-0101). */
import { flushPromises, mount } from '@vue/test-utils'
import {
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QDialog,
  QInput,
  QOptionGroup,
  Quasar,
  QToggle,
} from 'quasar'
import { afterEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import ExportDialog from '../ExportDialog.vue'

const { repos, downloadCsv } = vi.hoisted(() => ({
  repos: {
    groups: { list: vi.fn() },
    participants: { listPage: vi.fn() },
    accessLogs: { logClientEvent: vi.fn().mockResolvedValue({ ok: true }) },
  },
  downloadCsv: vi.fn(async (_filename: string, _csv: string) => true),
}))

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

vi.mock('@/stores/adminSession', () => ({ adminRepos: repos }))

vi.mock('@/utils/csv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/csv')>()
  return { ...actual, downloadCsv }
})

afterEach(() => {
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

const participant = (overrides: Record<string, unknown> = {}) => ({
  id: 'u1',
  pilgrimage: 'p1',
  firstName: 'Jan',
  lastName: 'Testowy',
  email: 'jan@example.com',
  phone: '500100100',
  status: 'confirmed',
  consentAt: '2026-01-02T10:00:00.000Z',
  ...overrides,
})

async function mountDialog() {
  return mount(ExportDialog, {
    attachTo: document.body,
    props: {
      modelValue: true,
      pilgrimageId: 'p1',
      pilgrimageSlug: 'pielgrzymka',
      selectedIds: [],
      filter: '',
      total: 1,
    },
    global: {
      plugins: [Quasar, i18n],
      components: {
        QBanner,
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QDialog,
        QInput,
        QOptionGroup,
        QToggle,
      },
    },
  })
}

describe('ExportDialog', () => {
  it('anulowanie emituje update:modelValue z false', async () => {
    const wrapper = await mountDialog()
    await flushPromises()

    const cancel = wrapper
      .findAllComponents(QBtn)
      .find((button) => String(button.props('label') ?? '') === 'Anuluj')
    if (!cancel) throw new Error('brak przycisku Anuluj')
    await cancel.trigger('click')
    await flushPromises()

    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    wrapper.unmount()
  })

  it('eksportuje kolumnę „Zgody przyjęte” z datą consent_at', async () => {
    repos.groups.list.mockResolvedValue({ ok: true, data: [] })
    repos.participants.listPage.mockResolvedValue({
      ok: true,
      data: { items: [participant()], page: 1, perPage: 500, totalItems: 1, totalPages: 1 },
    })

    const wrapper = await mountDialog()
    await flushPromises()
    const confirm = wrapper
      .findAllComponents(QBtn)
      .find((button) => String(button.props('label') ?? '') === 'Pobierz CSV')
    if (!confirm) throw new Error('brak przycisku Pobierz CSV')
    await confirm.trigger('click')
    await flushPromises()

    const csv = String(downloadCsv.mock.calls[0]?.[1] ?? '')
    const lines = csv.replace(/^\uFEFF/, '').split('\r\n')
    const header = lines[0]?.split(';') ?? []
    const row = lines[1]?.split(';') ?? []
    expect(header).toContain('Zgody przyjęte')
    expect(row[header.indexOf('Zgody przyjęte')]).toContain('2026')
    wrapper.unmount()
  })

  it('kolumna zgód jest pusta, gdy uczestnik nie ma consent_at', async () => {
    repos.groups.list.mockResolvedValue({ ok: true, data: [] })
    repos.participants.listPage.mockResolvedValue({
      ok: true,
      data: {
        items: [participant({ consentAt: '' })],
        page: 1,
        perPage: 500,
        totalItems: 1,
        totalPages: 1,
      },
    })

    const wrapper = await mountDialog()
    await flushPromises()
    const confirm = wrapper
      .findAllComponents(QBtn)
      .find((button) => String(button.props('label') ?? '') === 'Pobierz CSV')
    if (!confirm) throw new Error('brak przycisku Pobierz CSV')
    await confirm.trigger('click')
    await flushPromises()

    const csv = String(downloadCsv.mock.calls[0]?.[1] ?? '')
    const lines = csv.replace(/^\uFEFF/, '').split('\r\n')
    const header = lines[0]?.split(';') ?? []
    const row = lines[1]?.split(';') ?? []
    expect(row[header.indexOf('Zgody przyjęte')]).toBe('')
    wrapper.unmount()
  })
})
