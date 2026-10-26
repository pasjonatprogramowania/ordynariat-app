/**
 * Test dymny projektu web (T-01): dowód, że środowisko komponentowe działa —
 * alias `quasar` wskazuje build kliencki, a komponent Quasara montuje się
 * przez @vue/test-utils z wtyczką Quasar.
 *
 * Uwaga: epik mówi o `v-app` (Vuetify), ale repo używa Quasara 2 —
 * odpowiednikiem dowodu jest montowanie komponentu `q-btn`.
 */
import { mount } from '@vue/test-utils'
import { QBtn, Quasar } from 'quasar'
import { describe, expect, it } from 'vitest'

const SmokeUtd = {
  components: { QBtn },
  template: '<q-btn label="Dalej" data-testid="dalej" />',
}

describe('środowisko komponentowe (web)', () => {
  it('montuje komponent Quasara (q-btn) z wtyczką Quasar', () => {
    const wrapper = mount(SmokeUtd, {
      global: { plugins: [Quasar] },
    })

    expect(wrapper.find('[data-testid="dalej"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Dalej')
  })
})
