/**
 * Pasek akcji zbiorczych: licznik + Usuń / Przypisz / Publikuj.
 * Widoczny tylko przy zaznaczeniu; przyciski z etykietami (min. 44 px).
 */
import { mount } from '@vue/test-utils'
import { QBtn, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { describe, expect, it } from 'vitest'
import BulkActionsBar from '../BulkActionsBar.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  messages: {
    pl: {
      bulk: {
        selected: 'Zaznaczono {count}',
        delete: 'Usuń zaznaczone',
        assign: 'Przypisz',
      },
    },
  },
})

function mountBar(props: Record<string, unknown> = {}) {
  return mount(BulkActionsBar, {
    props: { count: 3, ...props },
    global: { plugins: [Quasar, i18n], components: { QBtn } },
  })
}

describe('BulkActionsBar', () => {
  it('ukrywa się przy pustym zaznaczeniu', () => {
    const wrapper = mountBar({ count: 0 })

    expect(wrapper.html()).not.toContain('bulk-bar')
  })

  it('pokazuje licznik i przycisk usuwania', () => {
    const wrapper = mountBar({ count: 3 })

    expect(wrapper.text()).toContain('Zaznaczono 3')
    const del = wrapper.get('[data-testid="bulk-delete"]')
    expect(del.text()).toContain('Usuń zaznaczone')
  })

  it('emituje delete po kliknięciu', async () => {
    const wrapper = mountBar({ count: 2 })

    await wrapper.get('[data-testid="bulk-delete"]').trigger('click')
    expect(wrapper.emitted('delete')).toHaveLength(1)
  })

  it('pokazuje przypisanie tylko gdy showAssign', () => {
    expect(mountBar({}).html()).not.toContain('bulk-assign')

    const wrapper = mountBar({ showAssign: true, assignLabel: 'Do grupy' })
    const btn = wrapper.get('[data-testid="bulk-assign"]')
    expect(btn.text()).toContain('Do grupy')
  })

  it('emituje assign i publish', async () => {
    const wrapper = mountBar({ showAssign: true, showPublish: true, publishLabel: 'Opublikuj' })

    await wrapper.get('[data-testid="bulk-assign"]').trigger('click')
    await wrapper.get('[data-testid="bulk-publish"]').trigger('click')
    expect(wrapper.emitted('assign')).toHaveLength(1)
    expect(wrapper.emitted('publish')).toHaveLength(1)
  })
})
