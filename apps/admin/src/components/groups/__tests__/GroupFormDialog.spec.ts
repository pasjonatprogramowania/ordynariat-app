/**
 * GroupFormDialog (ADR-0044): opiekun grupy to konto użytkownika z rolą
 * `opiekun` przypisane przez `users.guardian_group`; kontakt read-only,
 * fallback do starego tekstu, brak inputu `sort_order` (wartość przechodzi
 * w payloadzie bez zmian), `leader_participant` nie jest już wysyłany.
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

const { usersListPage, setGuardianGroup, create, update } = vi.hoisted(() => ({
  usersListPage: vi.fn(),
  setGuardianGroup: vi.fn(),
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
    users: { listPage: usersListPage, setGuardianGroup },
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
      common: { cancel: 'Anuluj', save: 'Zapisz', error: 'Błąd', loading: 'Ładowanie', empty: 'Brak' },
    },
  },
})

const guardian = {
  id: 'u1',
  email: 'opiekun@example.com',
  name: 'Opiekun Grupy',
  role: 'opiekun',
  assignedPilgrimage: 'p1',
  guardianGroup: 'g1',
  phone: '600100200',
}

const groupWithGuardian: Group = {
  id: 'g1',
  pilgrimage: 'p1',
  name: 'Grupa 1',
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
  usersListPage.mockReset()
  setGuardianGroup.mockReset()
  create.mockReset()
  update.mockReset()
})

describe('GroupFormDialog - v-model', () => {
  it('anulowanie emituje update:modelValue z false', async () => {
    usersListPage.mockResolvedValue({ ok: true, data: { items: [], totalItems: 0, page: 1 } })
    const wrapper = mountDialog(null)
    await openDialog(wrapper)

    const cancel = Array.from(document.body.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Anuluj'),
    )
    if (!cancel) throw new Error('brak przycisku Anuluj')
    cancel.click()
    await flushPromises()

    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    wrapper.unmount()
  })
})

describe('GroupFormDialog - opiekun z rolą (ADR-0044)', () => {
  it('pokazuje kontakt opiekuna z konta i ukrywa stary tekst', async () => {
    usersListPage.mockResolvedValue({ ok: true, data: { items: [guardian], totalItems: 1, page: 1 } })
    const wrapper = mountDialog(groupWithGuardian)
    await openDialog(wrapper)

    expect(document.body.textContent).toContain('+48 600 100 200')
    expect(document.body.querySelector('[data-testid="admin-group-leader-legacy"]')).toBeNull()
    wrapper.unmount()
  })

  it('bez konta opiekuna pokazuje fallback do starego tekstu', async () => {
    usersListPage.mockResolvedValue({ ok: true, data: { items: [], totalItems: 0, page: 1 } })
    const wrapper = mountDialog(groupWithGuardian)
    await openDialog(wrapper)

    const legacy = document.body.querySelector('[data-testid="admin-group-leader-legacy"]')
    expect(legacy?.textContent).toContain('Stary Tekst')
    wrapper.unmount()
  })

  it('zapis zachowuje sort_order, nie wysyła leaderParticipantId i przypina opiekuna', async () => {
    usersListPage.mockResolvedValue({
      ok: true,
      data: { items: [{ ...guardian, guardianGroup: undefined }], totalItems: 1, page: 1 },
    })
    update.mockResolvedValue({ ok: true, data: groupWithGuardian })
    setGuardianGroup.mockResolvedValue({ ok: true, data: guardian })
    const wrapper = mountDialog(groupWithGuardian)
    await openDialog(wrapper)

    expect(document.body.textContent).not.toContain('Kolejność')
    const select = wrapper.findComponent(QSelect)
    await select.setValue('u1')
    await flushPromises()
    saveButton().click()
    await flushPromises()

    expect(update).toHaveBeenCalledTimes(1)
    const payload = update.mock.calls[0]?.[1] as Record<string, unknown>
    expect(payload).toEqual(expect.objectContaining({ sortOrder: 3, name: 'Grupa 1' }))
    expect('leaderParticipantId' in payload).toBe(false)
    expect(setGuardianGroup).toHaveBeenCalledWith('u1', 'g1')
    wrapper.unmount()
  })

  it('listę opiekunów pobiera tylko z pielgrzymki grupy (przypisani lub bez przypisania)', async () => {
    usersListPage.mockResolvedValue({ ok: true, data: { items: [], totalItems: 0, page: 1 } })
    const wrapper = mountDialog(groupWithGuardian)
    await openDialog(wrapper)

    expect(usersListPage).toHaveBeenCalled()
    const call = usersListPage.mock.calls[0]?.[0] as { filter: string }
    expect(call.filter).toContain('role = "opiekun"')
    expect(call.filter).toContain('(assigned_pilgrimage = "p1" || assigned_pilgrimage = "")')
    wrapper.unmount()
  })
})
