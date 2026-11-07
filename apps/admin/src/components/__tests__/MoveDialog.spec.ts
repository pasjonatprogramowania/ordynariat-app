/**
 * Dialog przenoszenia treści do innej pielgrzymki (akcje zbiorcze).
 * QDialog teleportuje treść do body — montujemy z attachTo jak formDialogs.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { QBtn, QCard, QCardActions, QCardSection, QDialog, QSelect, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'
import MoveDialog from '../MoveDialog.vue'

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => ({
    available: [
      { id: 'p1', name: 'Pielgrzymka A' },
      { id: 'p2', name: 'Pielgrzymka B' },
    ],
  }),
}))

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  messages: {
    pl: {
      bulk: { moveTitle: 'Przenieś do pielgrzymki', moveConfirm: 'Wybierz pielgrzymkę docelową' },
      common: { cancel: 'Anuluj', save: 'Zapisz' },
    },
  },
})

function mountDialog() {
  return mount(MoveDialog, {
    props: { modelValue: true },
    attachTo: document.body,
    global: {
      plugins: [Quasar, i18n],
      components: { QBtn, QCard, QCardActions, QCardSection, QDialog, QSelect },
    },
  })
}

const byTestId = (id: string): Element => {
  const el = document.body.querySelector(`[data-testid="${id}"]`)
  if (!el) throw new Error(`brak [data-testid="${id}"]`)
  return el
}

describe('MoveDialog', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('emituje save z wybraną pielgrzymką', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    const select = wrapper.findComponent(QSelect)
    await select.setValue('p2')
    ;(byTestId('move-save') as HTMLElement).click()
    await flushPromises()

    expect(wrapper.emitted('save')).toEqual([['p2']])
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
  })

  it('nie zapisuje bez wyboru', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    expect((byTestId('move-save') as HTMLButtonElement).disabled).toBe(true)
    expect(wrapper.emitted('save')).toBeUndefined()
  })

  it('anulowanie zamyka bez zapisu', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    ;(byTestId('move-cancel') as HTMLElement).click()
    await flushPromises()

    expect(wrapper.emitted('save')).toBeUndefined()
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
  })
})
