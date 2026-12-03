/**
 * Testy przełącznika trybu widoku Edycja / Podgląd (issue #337 — S2):
 * role ARIA, aria-pressed, emisja update:modelValue, nawigacja klawiaturą,
 * brak dense/size="sm" i minimalny obszar dotyku 44x44 px.
 */
import { mount } from '@vue/test-utils'
import { QBtn, Quasar } from 'quasar'
import { describe, expect, it } from 'vitest'
import i18n from '@/i18n'
import ViewModeToggle from '../ViewModeToggle.vue'

function mountToggle(modelValue: 'edit' | 'preview' = 'edit') {
  return mount(ViewModeToggle, {
    props: { modelValue },
    global: {
      plugins: [Quasar, i18n],
      components: { QBtn },
    },
  })
}

describe('ViewModeToggle (S2)', () => {
  it('renderuje kontener role="group" z dwiema opcjami, etykietami i aria-pressed', () => {
    const wrapper = mountToggle('edit')
    const group = wrapper.get('[data-testid="admin-view-mode-toggle"]')
    expect(group.attributes('role')).toBe('group')
    expect(group.attributes('aria-label')).toBeTruthy()

    const editBtn = wrapper.get('[data-testid="admin-view-mode-edit"]')
    const previewBtn = wrapper.get('[data-testid="admin-view-mode-preview"]')

    expect(editBtn.text()).toContain('Edycja')
    expect(previewBtn.text()).toContain('Podgląd')
    expect(editBtn.attributes('aria-pressed')).toBe('true')
    expect(previewBtn.attributes('aria-pressed')).toBe('false')
    wrapper.unmount()
  })

  it('odzwierciedla tryb preview w aria-pressed', () => {
    const wrapper = mountToggle('preview')
    expect(wrapper.get('[data-testid="admin-view-mode-edit"]').attributes('aria-pressed')).toBe('false')
    expect(wrapper.get('[data-testid="admin-view-mode-preview"]').attributes('aria-pressed')).toBe('true')
    wrapper.unmount()
  })

  it('kliknięcie opcji emituje update:modelValue z wybranym trybem', async () => {
    const wrapper = mountToggle('edit')
    await wrapper.get('[data-testid="admin-view-mode-preview"]').trigger('click')
    expect(wrapper.emitted('update:modelValue')).toEqual([['preview']])

    await wrapper.setProps({ modelValue: 'preview' })
    await wrapper.get('[data-testid="admin-view-mode-edit"]').trigger('click')
    expect(wrapper.emitted('update:modelValue')).toEqual([['preview'], ['edit']])
    wrapper.unmount()
  })

  it('obsługuje klawiaturę: ArrowRight/End wybiera preview, ArrowLeft/Home wybiera edit', async () => {
    const wrapper = mountToggle('edit')
    const group = wrapper.get('[data-testid="admin-view-mode-toggle"]')

    await group.trigger('keydown', { key: 'ArrowRight' })
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['preview'])

    await group.trigger('keydown', { key: 'ArrowLeft' })
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['edit'])

    await group.trigger('keydown', { key: 'End' })
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['preview'])

    await group.trigger('keydown', { key: 'Home' })
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['edit'])
    wrapper.unmount()
  })

  it('nie używa dense ani size="sm" i ma klasę dotykową min 44x44 px', () => {
    const wrapper = mountToggle('edit')
    const buttons = wrapper.findAllComponents(QBtn)
    expect(buttons).toHaveLength(2)
    for (const btn of buttons) {
      expect(btn.props('dense')).toBe(false)
      expect(btn.props('size')).not.toBe('sm')
      expect(btn.props('noCaps')).toBe(true)
      expect(btn.classes()).toContain('utd-view-mode-toggle__btn')
    }
    wrapper.unmount()
  })
})
