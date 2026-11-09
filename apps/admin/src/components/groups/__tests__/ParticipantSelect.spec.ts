/**
 * ParticipantSelect (ADR-0041): opcje „imię nazwisko — telefon" z uczestników
 * pielgrzymki; wybór emituje rekord (`picked`); brak dialogu tworzenia.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { QItem, QItemSection, QSelect, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ParticipantSelect from '../ParticipantSelect.vue'

const { listPage } = vi.hoisted(() => ({ listPage: vi.fn() }))

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => ({}),
  adminRepos: { participants: { listPage } },
}))

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  messages: {
    pl: {
      groups: { leaderName: 'Opiekun' },
      common: { loading: 'Ładowanie…', empty: 'Brak', error: 'Błąd' },
    },
  },
})

const participant = (id: string, firstName: string, phone: string) => ({
  id,
  pilgrimage: 'p1',
  firstName,
  lastName: 'Kowalski',
  email: `${id}@example.com`,
  phone,
  status: 'confirmed',
  consentProcessing: true,
  consentHealth: false,
  consentImage: false,
})

afterEach(() => {
  document.body.innerHTML = ''
  listPage.mockReset()
})

describe('ParticipantSelect', () => {
  it('listuje uczestników jako „imię nazwisko — telefon"', async () => {
    listPage.mockResolvedValue({
      ok: true,
      data: {
        items: [participant('u1', 'Jan', '600100200'), participant('u2', 'Anna', '600300400')],
        totalItems: 2,
        page: 1,
      },
    })
    const wrapper = mount(ParticipantSelect, {
      props: { modelValue: null, pilgrimageId: 'p1' },
      global: { plugins: [Quasar, i18n], components: { QItem, QItemSection, QSelect } },
      attachTo: document.body,
    })
    await flushPromises()

    const options = wrapper.findComponent(QSelect).props('options') as Array<{ label: string }>
    expect(options.map((option) => option.label)).toEqual([
      'Jan Kowalski — 600100200',
      'Anna Kowalski — 600300400',
    ])
    expect(listPage).toHaveBeenCalledWith(
      'p1',
      expect.objectContaining({ page: 1, perPage: 500, sort: 'last_name' }),
    )
    wrapper.unmount()
  })

  it('wybór emituje id i pełny rekord (picked), bez dialogu tworzenia', async () => {
    listPage.mockResolvedValue({
      ok: true,
      data: { items: [participant('u1', 'Jan', '600100200')], totalItems: 1, page: 1 },
    })
    const wrapper = mount(ParticipantSelect, {
      props: { modelValue: null, pilgrimageId: 'p1' },
      global: { plugins: [Quasar, i18n], components: { QItem, QItemSection, QSelect } },
      attachTo: document.body,
    })
    await flushPromises()

    await wrapper.findComponent(QSelect).vm.$emit('update:modelValue', 'u1')
    await flushPromises()

    expect(wrapper.emitted('update:modelValue')).toEqual([['u1']])
    const picked = wrapper.emitted('picked')?.[0]?.[0] as { id: string } | undefined
    expect(picked?.id).toBe('u1')
    expect(document.body.textContent ?? wrapper.html()).not.toContain('person-add')
    wrapper.unmount()
  })
})
