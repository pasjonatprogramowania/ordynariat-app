import { flushPromises, mount } from '@vue/test-utils'
import {
  QBadge,
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QDialog,
  QIcon,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
  QOptionGroup,
  QSelect,
  Quasar,
} from 'quasar'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import PlanAdminView from '@/views/PlanAdminView.vue'

const harness = vi.hoisted(() => ({
  removeEvent: vi.fn(),
  updateEvent: vi.fn(),
  listDays: vi.fn(),
  listEvents: vi.fn(),
}))

vi.mock('vue-router', () => ({ useRoute: () => ({ params: { id: 'pil-1' } }) }))

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => ({
    activeId: 'pil-1',
    hasContext: true,
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  }),
}))

vi.mock('@/stores/adminSession', () => {
  const repos = {
    planDays: { list: harness.listDays, setPlanPublished: vi.fn(), remove: vi.fn() },
    events: { list: harness.listEvents, update: harness.updateEvent, remove: harness.removeEvent },
    groups: { list: vi.fn().mockResolvedValue({ ok: true, data: [] }) },
    accessLogs: { logClientEvent: vi.fn() },
  }
  return {
    useAdminSessionStore: () => ({ repos, canEdit: true, isStaff: true }),
    adminRepos: repos,
  }
})

const mountView = async () => {
  const wrapper = mount(PlanAdminView, {
    global: {
      plugins: [Quasar, i18n],
      components: {
        QBadge,
        QBanner,
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QDialog,
        QIcon,
        QItem,
        QItemLabel,
        QItemSection,
        QList,
        QOptionGroup,
        QSelect,
      },
      stubs: { DayFormDialog: true, EventFormDialog: true },
    },
  })
  await flushPromises()
  return wrapper
}

describe('PlanAdminView (PR-11)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    harness.listDays.mockResolvedValue({
      ok: true,
      data: [{ id: 'day-1', dayNumber: 1, date: '2026-08-01', isPublished: true }],
    })
    harness.listEvents.mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'ev-1',
          day: 'day-1',
          title: 'Msza poranna',
          type: 'mass',
          startsAt: '2026-08-01T06:00:00.000Z',
        },
      ],
    })
    harness.removeEvent.mockResolvedValue({ ok: true, data: undefined })
    harness.updateEvent.mockResolvedValue({ ok: true, data: { id: 'ev-1' } })
    document.body.innerHTML = ''
  })

  it('przesunięcie wydarzenia strzałką zapisuje spójne sortOrder', async () => {
    harness.listEvents.mockResolvedValue({
      ok: true,
      data: [
        {
          id: 'ev-1',
          day: 'day-1',
          title: 'Msza poranna',
          type: 'mass',
          startsAt: '2026-08-01T06:00:00.000Z',
          sortOrder: 0,
        },
        {
          id: 'ev-2',
          day: 'day-1',
          title: 'Śniadanie',
          type: 'meal',
          startsAt: '2026-08-01T07:00:00.000Z',
          sortOrder: 1,
        },
      ],
    })
    const wrapper = await mountView()
    await wrapper.find('[data-testid="admin-plan-event-reorder-up-ev-2"]').trigger('click')
    await flushPromises()

    expect(harness.updateEvent).toHaveBeenCalledWith(
      'ev-2',
      { sortOrder: 0 },
      { expectedUpdatedAt: undefined },
    )
    expect(harness.updateEvent).toHaveBeenCalledWith(
      'ev-1',
      { sortOrder: 1 },
      { expectedUpdatedAt: undefined },
    )
  })

  it('usunięcie wydarzenia wymaga potwierdzenia', async () => {
    const wrapper = await mountView()
    const deleteButton = wrapper
      .findAll('button')
      .find((button) => button.attributes('aria-label') === 'Usuń wydarzenie')
    expect(deleteButton).toBeDefined()

    await deleteButton?.trigger('click')
    expect(harness.removeEvent).not.toHaveBeenCalled()

    const confirm = document.body.querySelector(
      '[data-testid="admin-plan-delete-event-confirm"]',
    ) as HTMLElement | null
    expect(confirm).not.toBeNull()
    confirm?.click()
    await flushPromises()

    expect(harness.removeEvent).toHaveBeenCalledWith('ev-1')
  })
})
