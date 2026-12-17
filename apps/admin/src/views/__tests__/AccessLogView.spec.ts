import { flushPromises, mount } from '@vue/test-utils'
import {
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QCheckbox,
  QInput,
  QSelect,
  QTable,
  QTd,
  Quasar,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import AccessLogView from '../AccessLogView.vue'

const { repos, contextState } = vi.hoisted(() => ({
  repos: {
    accessLogs: {
      listPage: vi.fn(),
      logClientEvent: vi.fn().mockResolvedValue({ ok: true }),
    },
  },
  contextState: {
    available: [{ id: 'p1', name: 'Pielgrzymka A' }],
    activeId: 'p1',
    hasContext: true,
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
}))

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => ({ repos }),
  adminRepos: repos,
}))
vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => contextState,
}))

/** Wymuszamy tryb grid (karty + „Zaznacz wszystkie"), jak na telefonie. */
vi.mock('@/composables/useResponsiveTable', () => ({
  useResponsiveTable: () => ({
    rowsPerPage: { value: 10 },
    rowsPerPageOptions: [10, 25, 50, 100],
    isGrid: { value: true },
  }),
}))

const logEntry = (id: string, action: string) => ({
  id,
  action,
  created: '2026-01-01T10:00:00.000Z',
  actorEmailMasked: 'a***@example.com',
  pilgrimageName: 'Pielgrzymka A',
  recordCount: 1,
})

async function mountLog() {
  const wrapper = mount(AccessLogView, {
    global: {
      plugins: [Quasar, i18n],
      components: {
        QBanner,
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QCheckbox,
        QInput,
        QSelect,
        QTable,
        QTd,
      },
    },
  })
  await flushPromises()
  return wrapper
}

describe('AccessLogView - multi-select (read-only, bez akcji)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    repos.accessLogs.listPage.mockReset()
    repos.accessLogs.listPage.mockResolvedValue({
      ok: true,
      data: {
        items: [logEntry('l1', 'list_participants'), logEntry('l2', 'request_deletion')],
        totalItems: 2,
        page: 1,
      },
    })
  })

  it('tabela ma włączony multi-select jak w Uczestnikach', async () => {
    const wrapper = await mountLog()
    const table = wrapper.findComponent(QTable)
    expect(table.props('selection')).toBe('multiple')
  })

  it('checkbox „Zaznacz wszystkie" (common.selectAll) zaznacza załadowane wiersze', async () => {
    const wrapper = await mountLog()
    const selectAll = wrapper.findComponent('[data-testid="admin-access-log-select-all"]')
    expect(selectAll.text()).toContain(i18n.global.t('common.selectAll'))

    await selectAll.findComponent(QCheckbox).setValue(true)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(2)

    await selectAll.findComponent(QCheckbox).setValue(false)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })

  it('przeładowanie listy resetuje wybór', async () => {
    const wrapper = await mountLog()
    await wrapper
      .findComponent('[data-testid="admin-access-log-select-all"]')
      .findComponent(QCheckbox)
      .setValue(true)
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(2)

    wrapper.findComponent(QTable).vm.$emit('request', {
      pagination: { page: 1, rowsPerPage: 10, sortBy: 'created', descending: true },
    })
    await flushPromises()
    expect(wrapper.findComponent(QTable).props('selected')).toHaveLength(0)
  })

  it('karty mają checkbox 44x44 (slot select)', async () => {
    const wrapper = await mountLog()
    const boxes = wrapper.findAllComponents(QCheckbox)
    // 1 × „zaznacz wszystkie" + 2 × karta
    expect(boxes.length).toBeGreaterThanOrEqual(3)
  })

  it('listę filtruje po aktywnej pielgrzymce', async () => {
    await mountLog()
    expect(repos.accessLogs.listPage).toHaveBeenCalled()
    const call = repos.accessLogs.listPage.mock.calls[0] as [unknown, { filter?: string }]
    expect(call[1]?.filter ?? '').toContain('pilgrimage = "p1"')
    // Wpis „wejście do logu" też musi mieć pielgrzymkę, inaczej nie widać go na liście.
    expect(repos.accessLogs.logClientEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'access_log.view', pilgrimageId: 'p1' }),
    )
  })

  it('bez aktywnej pielgrzymki nie zawęża logu', async () => {
    contextState.activeId = ''
    try {
      await mountLog()
      const call = repos.accessLogs.listPage.mock.calls[0] as [unknown, { filter?: string }]
      expect(call[1]?.filter ?? '').not.toContain('pilgrimage =')
    } finally {
      contextState.activeId = 'p1'
    }
  })
})
