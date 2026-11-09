/**
 * GroupAddParticipantsDialog (C): członkowie grupy wstępnie zaznaczeni;
 * zapis dopina nowych (`assignParticipants(..., groupId)`) i odpina
 * odznaczonych (`assignParticipants(..., null)`).
 */
import { flushPromises, mount } from '@vue/test-utils'
import {
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QCheckbox,
  QDialog,
  QIcon,
  QInput,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
  QPagination,
  Quasar,
} from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'
import GroupAddParticipantsDialog from '../GroupAddParticipantsDialog.vue'

const { listPage, assignParticipants } = vi.hoisted(() => ({
  listPage: vi.fn(),
  assignParticipants: vi.fn(),
}))

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => ({}),
  adminRepos: { participants: { listPage }, groups: { assignParticipants } },
}))

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  messages: {
    pl: {
      participants: {
        assignTitle: 'Przypisz do grupy',
        assignSelected: 'Zaznaczono {count}',
        search: 'Szukaj',
      },
      groups: { saved: 'Zapisano' },
      common: { cancel: 'Anuluj', confirm: 'Potwierdź', empty: 'Brak', error: 'Błąd' },
    },
  },
})

const participant = (id: string, firstName: string, group?: string) => ({
  id,
  pilgrimage: 'p1',
  firstName,
  lastName: 'Kowalski',
  email: `${id}@example.com`,
  phone: '600100200',
  status: 'confirmed',
  ...(group ? { group } : {}),
  consentProcessing: true,
  consentHealth: false,
  consentImage: false,
})

const mountDialog = () =>
  mount(GroupAddParticipantsDialog, {
    props: { modelValue: false, pilgrimageId: 'p1', groupId: 'g1', groupName: 'Grupa 1' },
    global: {
      plugins: [Quasar, i18n],
      components: {
        QBanner,
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QCheckbox,
        QDialog,
        QIcon,
        QInput,
        QItem,
        QItemLabel,
        QItemSection,
        QList,
        QPagination,
      },
    },
    attachTo: document.body,
  })

/** Dialog ładuje dane przy OTWARCIU (jak w GroupsView: v-model false -> true). */
const openDialog = async (wrapper: ReturnType<typeof mountDialog>): Promise<void> => {
  await wrapper.setProps({ modelValue: true })
  await flushPromises()
}

afterEach(() => {
  document.body.innerHTML = ''
  listPage.mockReset()
  assignParticipants.mockReset()
})

describe('GroupAddParticipantsDialog', () => {
  it('wstępnie zaznacza członków grupy; zapis dopina i odpina', async () => {
    listPage.mockImplementation(async (_collection: string, options: { filter?: string }) => {
      if (options.filter?.includes('group =')) {
        return {
          ok: true,
          data: { items: [participant('u1', 'Jan', 'g1')], totalItems: 1, page: 1 },
        }
      }
      return {
        ok: true,
        data: {
          items: [participant('u1', 'Jan', 'g1'), participant('u2', 'Anna')],
          totalItems: 2,
          page: 1,
        },
      }
    })
    assignParticipants.mockResolvedValue({ ok: true, data: { updated: 1 } })
    const wrapper = mountDialog()
    await openDialog(wrapper)

    // QDialog teleportuje do body - szukamy w dokumencie (wzór z GroupsView.spec).
    const box = (id: string): HTMLElement => {
      const element = document.body.querySelector(
        `[data-testid="admin-group-member-${id}"]`,
      ) as HTMLElement | null
      if (!element) throw new Error(`brak checkboxa uczestnika ${id}`)
      return element
    }
    const isChecked = (id: string): boolean => box(id).getAttribute('aria-checked') === 'true'

    // u1 (członek) zaznaczony, u2 nie.
    expect(isChecked('u1')).toBe(true)
    expect(isChecked('u2')).toBe(false)

    // Odpinamy u1, dopinamy u2.
    box('u1').click()
    await flushPromises()
    box('u2').click()
    await flushPromises()

    const save = document.body.querySelector('[data-testid="admin-group-members-save"]') as HTMLElement | null
    if (!save) throw new Error('brak przycisku zapisu')
    save.click()
    await flushPromises()

    expect(assignParticipants).toHaveBeenCalledWith('p1', ['u2'], 'g1')
    expect(assignParticipants).toHaveBeenCalledWith('p1', ['u1'], null)
    expect(wrapper.emitted('saved')).toHaveLength(1)
    wrapper.unmount()
  })

  it('bez zmian nie woła API i zamyka dialog', async () => {
    listPage.mockImplementation(async () => ({
      ok: true,
      data: { items: [participant('u1', 'Jan', 'g1')], totalItems: 1, page: 1 },
    }))
    const wrapper = mountDialog()
    await openDialog(wrapper)

    const save = document.body.querySelector('[data-testid="admin-group-members-save"]') as HTMLElement | null
    if (!save) throw new Error('brak przycisku zapisu')
    save.click()
    await flushPromises()

    expect(assignParticipants).not.toHaveBeenCalled()
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([false])
    wrapper.unmount()
  })
})
