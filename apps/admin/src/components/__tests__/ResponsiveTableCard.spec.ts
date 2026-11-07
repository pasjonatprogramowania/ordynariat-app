/**
 * Karta mobilna wiersza QTable: tytuł, pola label-wartość, akcje pod treścią.
 */
import { mount } from '@vue/test-utils'
import { QBadge, QBtn, QCard, QCardActions, QCardSection, QSeparator, Quasar } from 'quasar'
import { describe, expect, it } from 'vitest'
import ResponsiveTableCard from '../ResponsiveTableCard.vue'

function mountCard(slots: Record<string, string>) {
  return mount(ResponsiveTableCard, {
    props: { title: 'Barka', testid: 'admin-song-row-s1' },
    slots,
    global: {
      plugins: [Quasar],
      components: { QBadge, QBtn, QCard, QCardActions, QCardSection, QSeparator },
    },
  })
}

describe('ResponsiveTableCard', () => {
  it('pokazuje tytuł i zachowuje data-testid wiersza', () => {
    const wrapper = mountCard({ default: '<div class="rtc-field">pole</div>' })

    // `get` rzuca wyjątek, gdy selektora nie ma - sam brak elementu failuje test.
    wrapper.get('[data-testid="admin-song-row-s1"]')
    expect(wrapper.text()).toContain('Barka')
  })

  it('renderuje pary label-wartość i akcje pod treścią', () => {
    const wrapper = mountCard({
      default: `
        <div class="rtc-field"><span class="rtc-label">Status</span>
        <span class="rtc-value">Opublikowana</span></div>`,
      actions: '<q-btn label="Edytuj" />',
    })

    expect(wrapper.text()).toContain('Status')
    expect(wrapper.text()).toContain('Opublikowana')
    const actions = wrapper.get('.rtc-actions')
    expect(actions.text()).toContain('Edytuj')
    // Akcje są po treści karty, nie obok niej.
    expect(wrapper.html().indexOf('rtc-fields') < wrapper.html().indexOf('rtc-actions')).toBe(true)
  })

  it('ukrywa sekcję akcji, gdy brak slotu actions', () => {
    const wrapper = mountCard({ default: 'samo pole' })

    expect(wrapper.html()).not.toContain('rtc-actions')
  })

  it('zachowuje badge statusu w karcie', () => {
    const wrapper = mountCard({
      default: '<span class="rtc-value"><q-badge color="positive">Aktywna</q-badge></span>',
    })

    expect(wrapper.text()).toContain('Aktywna')
  })
})
