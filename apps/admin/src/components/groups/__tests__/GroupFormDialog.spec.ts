/**
 * GroupFormDialog (ADR-0041): opiekun jako link do uczestnika
 * (`leaderParticipantId`), kontakt read-only, fallback do starego tekstu,
 * brak inputu `sort_order` (wartość przechodzi w payloadzie bez zmian).
 */
import { flushPromises, mount } from '@vue/test-utils'
import {
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QDialog,
  QIcon,
  QInput,
  QItem,
  QItemSection,
  QSelect,
  Quasar,
} from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Group } from '@ordynariat/shared'
import GroupFormDialog from '../GroupFormDialog.vue'

const { listPage, getById, create, update } = vi.hoisted(() => ({
  listPage: vi.fn(),
  getById: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
}))

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => ({}),
  adminRepos: {
    participants: { listPage, getById },
    groups: { create, update },
  },
}))

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  messages: {
    pl: {
      groups: {
        edit: 'Edytuj grupę',
        create: 'Nowa grupa',
        name: 'Nazwa',
        leaderName: 'Opiekun',
        capacity: 'Limit miejsc',
        color: 'Kolor',
        saved: 'Zapisano',
      },
      validation: { name: 'Podaj nazwę.', required: 'Wymagane.' },
      common: { cancel: 'Anuluj', save: 'Zapisz', error: 'Błąd', loading: 'Ładowanie…', empty: 'Brak' },
    },
  },
})

const leader = {
  id: 'u1',
  pilgrimage: 'p1',
  firstName: 'Jan',
  lastName: 'Kowalski',
  email: 'jan@example.com',
  phone: '600100200',
  status: 'confirmed',
  consentProcessing: true,
  consentHealth: false,
  consentImage: false,
}

const groupWithLeader: Group = {
  id: 'g1',
  pilgrimage: 'p1',
  name: 'Grupa 1',
  leaderParticipantId: 'u1',
  leaderName: 'Stary Tekst',
  leaderPhone: '+48 000 000 000',
  color: '#8B0000',
  sortOrder: 3,
}

const mountDialog = (group: Group | null) =>
  mount(GroupFormDialog, {
    props: { modelValue: false, pilgrimageId: 'p1', group },
    global: {
      plugins: [Quasar, i18n],
      components: {
        QBanner,
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QDialog,
        QIcon,
        QInput,
        QItem,
        QItemSection,
        QSelect,
      },
    },
    attachTo: document.body,
  })

const openDialog = async (wrapper: ReturnType<typeof mountDialog>): Promise<void> => {
  await wrapper.setProps({ modelValue: true })
  await flushPromises()
}

const saveButton = (): HTMLElement => {
  const buttons = Array.from(document.body.querySelectorAll('button'))
  const save = buttons.find((button) => button.textContent?.includes('Zapisz'))
  if (!save) throw new Error('brak przycisku Zapisz')
  return save as HTMLElement
}

afterEach(() => {
  document.body.innerHTML = ''
  listPage.mockReset()
  getById.mockReset()
  create.mockReset()
  update.mockReset()
})

describe('GroupFormDialog - opiekun jako link (ADR-0041)', () => {
  it('pokazuje kontakt opiekuna z rekordu i fallback ukrywa stary tekst', async () => {
    listPage.mockResolvedValue({ ok: true, data: { items: [leader], totalItems: 1, page: 1 } })
    getById.mockResolvedValue({ ok: true, data: leader })
    const wrapper = mountDialog(groupWithLeader)
    await openDialog(wrapper)

    expect(document.body.textContent).toContain('600100200')
    expect(document.body.querySelector('[data-testid="admin-group-leader-legacy"]')).toBeNull()
    wrapper.unmount()
  })

  it('bez linku pokazuje fallback do starego tekstu', async () => {
    listPage.mockResolvedValue({ ok: true, data: { items: [], totalItems: 0, page: 1 } })
    const wrapper = mountDialog({ ...groupWithLeader, leaderParticipantId: undefined })
    await openDialog(wrapper)

    const legacy = document.body.querySelector('[data-testid="admin-group-leader-legacy"]')
    expect(legacy?.textContent).toContain('Stary Tekst')
    wrapper.unmount()
  })

  it('zapis edycji zachowuje sort_order i wysyła leaderParticipantId', async () => {
    listPage.mockResolvedValue({ ok: true, data: { items: [leader], totalItems: 1, page: 1 } })
    getById.mockResolvedValue({ ok: true, data: leader })
    update.mockResolvedValue({ ok: true, data: groupWithLeader })
    const wrapper = mountDialog(groupWithLeader)
    await openDialog(wrapper)

    // Brak inputu Kolejność w formularzu.
    expect(document.body.textContent).not.toContain('Kolejność')
    saveButton().click()
    await flushPromises()

    expect(update).toHaveBeenCalledTimes(1)
    expect(update.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({ sortOrder: 3, leaderParticipantId: 'u1', name: 'Grupa 1' }),
    )
    wrapper.unmount()
  })
})
