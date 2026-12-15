import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import {
  Notify,
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QDialog,
  QInput,
  QSelect,
  Quasar,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import PersonFormDialog from '../PersonFormDialog.vue'

const { repos } = vi.hoisted(() => ({
  repos: { people: { create: vi.fn(), update: vi.fn() } },
}))

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => ({
    available: [
      { id: 'p1', name: 'Pielgrzymka A' },
      { id: 'p2', name: 'Pielgrzymka B' },
    ],
  }),
}))

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => ({ canEdit: true, isStaff: true }),
  adminRepos: repos,
}))

const quasarComponents = { QBanner, QBtn, QCard, QCardActions, QCardSection, QDialog, QInput, QSelect }

const contact = {
  id: 'c1',
  pilgrimage: 'p1',
  name: 'Anna Nowak',
  role: '',
  phone: '',
  email: '',
  notes: '',
  sortOrder: 1,
  updatedAt: '2026-01-01T10:00:00.000Z',
}

async function mountDialog(props: Record<string, unknown>) {
  setActivePinia(createPinia())
  const wrapper = mount(PersonFormDialog, {
    attachTo: document.body,
    props: { modelValue: true, pilgrimageId: 'p1', person: null, ...props },
    global: { plugins: [[Quasar, { plugins: { Notify } }], i18n], components: quasarComponents },
  })
  await flushPromises()
  return wrapper
}

/** QDialog teleportuje treść do body, ale komponenty zostają w drzewie wrappera. */
async function clickSave(wrapper: VueWrapper) {
  const save = wrapper.findAllComponents(QBtn).filter((btn) => btn.props('color') === 'primary')
  expect(save).toHaveLength(1)
  await save[0]?.trigger('click')
  await flushPromises()
}

function typeName(wrapper: VueWrapper, value: string) {
  wrapper.findAllComponents(QInput)[0]?.vm.$emit('update:modelValue', value)
}

describe('PersonFormDialog - wybór pielgrzymek przy dodawaniu', () => {
  it('bez lockTarget przy dodawaniu osoby widać wybór pielgrzymek (książka kontaktów wielu pielgrzymek)', async () => {
    const wrapper = await mountDialog({})
    expect(wrapper.findComponent(QSelect).exists()).toBe(true)
    wrapper.unmount()
  })

  it('z lockTarget wybór pielgrzymek jest ukryty: osoba trafia tylko do aktywnej pielgrzymki', async () => {
    const wrapper = await mountDialog({ lockTarget: true })
    expect(wrapper.findComponent(QSelect).exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('PersonFormDialog - pielgrzymka zapisu', () => {
  beforeEach(() => {
    repos.people.create.mockReset()
    repos.people.update.mockReset()
    repos.people.create.mockResolvedValue({ ok: true, data: {} })
    repos.people.update.mockResolvedValue({ ok: true, data: {} })
  })

  it('bez lockTarget nowa osoba trafia do pielgrzymki domyślnie wybranej (aktywnej przy otwarciu)', async () => {
    const wrapper = await mountDialog({ pilgrimageId: 'p1' })
    typeName(wrapper, 'Jan Kowalski')
    await clickSave(wrapper)
    expect(repos.people.create).toHaveBeenCalledTimes(1)
    expect(repos.people.create.mock.calls[0]?.[0]).toMatchObject({ pilgrimage: 'p1' })
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
    wrapper.unmount()
  })

  it('edycja zachowuje pielgrzymkę rekordu, nawet gdy aktywny kontekst się zmienił', async () => {
    const wrapper = await mountDialog({ person: contact, pilgrimageId: 'p1' })
    await wrapper.setProps({ pilgrimageId: 'p2' })
    await clickSave(wrapper)
    expect(repos.people.update).toHaveBeenCalledTimes(1)
    expect(repos.people.update.mock.calls[0]?.[1]).toMatchObject({ pilgrimage: 'p1' })
    wrapper.unmount()
  })

  it('z lockTarget nowa osoba trafia do pielgrzymki aktywnej w chwili zapisu', async () => {
    const wrapper = await mountDialog({ lockTarget: true, pilgrimageId: 'p1' })
    typeName(wrapper, 'Jan Kowalski')
    await wrapper.setProps({ pilgrimageId: 'p2' })
    await clickSave(wrapper)
    expect(repos.people.create).toHaveBeenCalledTimes(1)
    expect(repos.people.create.mock.calls[0]?.[0]).toMatchObject({ pilgrimage: 'p2' })
    wrapper.unmount()
  })
})
