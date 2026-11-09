/**
 * UsersView dla ADR-0044: lista pokazuje wszystkie funkcje w zakresie
 * pielgrzymki (także role `user`), a wyszukiwanie dokłada tylko frazę.
 */
import { flushPromises, mount } from '@vue/test-utils'
import {
  QBadge,
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QCheckbox,
  QDialog,
  QIcon,
  QInput,
  QSelect,
  QTable,
  QTd,
  Quasar,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'
import i18n from '@/i18n'
import UsersView from '../UsersView.vue'

const { sessionState, contextState, repos } = vi.hoisted(() => ({
  sessionState: {
    isSuperadmin: true,
    userId: 'u-admin',
    user: { id: 'u-admin', role: 'admin', assignedPilgrimage: 'p1' },
  },
  contextState: {
    available: [{ id: 'p1', name: 'Pielgrzymka A' }],
    activeId: 'p1',
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
  repos: { users: { listPage: vi.fn(), assignPilgrimage: vi.fn(), remove: vi.fn() } },
}))

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => sessionState,
  adminRepos: repos,
}))
vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => contextState,
}))
vi.mock('@/composables/useResponsiveTable', () => ({
  rowsPerPageOptions: [10, 25, 50, 100],
  useResponsiveTable: () => ({
    rowsPerPage: computed(() => 10),
    rowsPerPageOptions: [10, 25, 50, 100],
    isGrid: computed(() => true),
  }),
}))

const userRow = (id: string, email: string, role: string) => ({
  id,
  email,
  role,
  assignedPilgrimage: 'p1',
  createdAt: '2024-01-01T00:00:00Z',
  lastLoginAt: null,
})

async function mountUsers() {
  const wrapper = mount(UsersView, {
    global: {
      plugins: [Quasar, i18n],
      components: {
        QBadge,
        QBanner,
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QCheckbox,
        QDialog,
        QIcon,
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

describe('UsersView - funkcje kont (ADR-0044)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    document.body.innerHTML = ''
    repos.users.listPage.mockReset()
    repos.users.listPage.mockResolvedValue({
      ok: true,
      data: {
        items: [
          userRow('u1', 'a@example.com', 'admin'),
          userRow('u2', 'o@example.com', 'opiekun'),
          userRow('u3', 'u@example.com', 'user'),
        ],
        totalItems: 3,
        page: 1,
      },
    })
  })

  it('zapytanie startowe nie odcina roli user', async () => {
    const wrapper = await mountUsers()

    expect(repos.users.listPage).toHaveBeenCalled()
    const options = repos.users.listPage.mock.calls[0]?.[0] as { filter?: string }
    expect(options.filter ?? '').not.toContain('role != "user"')
    wrapper.unmount()
  })

  it('wyszukiwanie dokłada tylko frazę e-mail', async () => {
    const wrapper = await mountUsers()
    await wrapper.findComponent(QInput).setValue('o@example.com')
    await new Promise((r) => setTimeout(r, 400))
    await flushPromises()

    const last = repos.users.listPage.mock.calls.at(-1)?.[0] as { filter?: string }
    expect(last.filter ?? '').toContain('email ~ "o@example.com"')
    expect(last.filter ?? '').not.toContain('role != "user"')
    wrapper.unmount()
  })

  it('tabela pokazuje uczestników, opiekunów i organizatorów', async () => {
    const wrapper = await mountUsers()
    const table = wrapper.findComponent(QTable)
    const rows = table.props('rows') as Array<{ role: string }>

    expect(rows).toHaveLength(3)
    expect(rows.some((row) => row.role === 'user')).toBe(true)
    wrapper.unmount()
  })
})
