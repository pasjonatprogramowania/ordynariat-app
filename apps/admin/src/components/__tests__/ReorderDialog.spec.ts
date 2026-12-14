import { flushPromises, mount } from '@vue/test-utils'
import {
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QDialog,
  QIcon,
  QItem,
  QItemSection,
  QList,
  Quasar,
} from 'quasar'
import { afterEach, describe, expect, it } from 'vitest'
import i18n from '@/i18n'
import ReorderDialog from '../ReorderDialog.vue'

afterEach(() => {
  document.body.innerHTML = ''
})

const mountDialog = async (
  items = [
    { id: '1', label: 'Pierwsza' },
    { id: '2', label: 'Druga' },
    { id: '3', label: 'Trzecia' },
  ],
) => {
  const wrapper = mount(ReorderDialog, {
    attachTo: document.body,
    props: { modelValue: true, title: 'Kolejność testowa', items },
    global: {
      plugins: [Quasar, i18n],
      components: { QBtn, QCard, QCardActions, QCardSection, QDialog, QIcon, QItem, QItemSection, QList },
    },
  })
  await flushPromises()
  return wrapper
}

describe('ReorderDialog (#500)', () => {
  it('renderuje listę z uchwytem/strzałkami, przestawia elementy i emituje save z nową kolejnością ID', async () => {
    const wrapper = await mountDialog()

    const downFirst = document.body.querySelector<HTMLElement>('[data-testid="reorder-dialog-down-1"]')
    expect(downFirst).not.toBeNull()
    downFirst?.click()
    await flushPromises()

    const save = document.body.querySelector<HTMLElement>('[data-testid="reorder-dialog-save"]')
    save?.click()
    await flushPromises()

    expect(wrapper.emitted('save')).toEqual([[['2', '1', '3']]])
    wrapper.unmount()
  })

  it('pokazuje komunikat pustego stanu, gdy lista jest pusta', async () => {
    const wrapper = await mountDialog([])
    expect(document.body.textContent).toContain('Brak elementów')
    wrapper.unmount()
  })
})
