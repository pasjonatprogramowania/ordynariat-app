/**
 * Testy komponentu ankiety w stylu WhatsAppa (ChatPollCard).
 */
import { flushPromises, mount } from '@vue/test-utils'
import { QBtn, QCard, QCardActions, QCardSection, QDialog, QIcon, QSeparator, Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it } from 'vitest'
import pl from '@/locales/pl.json'
import ChatPollCard from '@ordynariat/ui/ChatPollCard.vue'

const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl } })

const mountPoll = () =>
  mount(ChatPollCard, {
    attachTo: document.body,
    props: {
      poll: {
        id: 'poll-1',
        room: 'room-1',
        author: 'u-anna',
        question: 'O której godzinie zbiórka?',
        options: [
          { id: 'o1', label: '7:00' },
          { id: 'o2', label: '8:00' },
          { id: 'o3', label: '21:00' },
        ],
        multi: false,
      },
      votes: [
        { id: 'v1', poll: 'poll-1', user: 'u-anna', optionId: 'o1' },
        { id: 'v2', poll: 'poll-1', user: 'u-jan', optionId: 'o1' },
        { id: 'v3', poll: 'poll-1', user: 'u-piotr', optionId: 'o2' },
      ],
      currentUserId: 'u-jan',
      mine: false,
      userNames: { 'u-anna': 'Anna N.', 'u-jan': 'Jan K.', 'u-piotr': 'Piotr Z.' },
    },
    global: {
      plugins: [Quasar, i18n],
      components: { QBtn, QCard, QCardActions, QCardSection, QDialog, QIcon, QSeparator },
    },
  })

afterEach(() => {
  document.body.innerHTML = ''
})

describe('ChatPollCard: ankieta w stylu WhatsAppa', () => {
  it('renderuje pytanie, liczniki głosów oraz paski postępu skalowane do maxVotes', () => {
    const wrapper = mountPoll()

    expect(wrapper.text()).toContain('O której godzinie zbiórka?')
    const options = wrapper.findAll('[data-testid="poll-option"]')
    expect(options).toHaveLength(3)
    const [opt0, opt1] = options
    if (!opt0 || !opt1) throw new Error('expected 3 options')

    expect(opt0.attributes('aria-pressed')).toBe('true')
    expect(opt1.attributes('aria-pressed')).toBe('false')
    expect(opt0.text()).toContain('7:00')
    expect(opt0.text()).toContain('2')

    const bars = wrapper.findAll('[data-testid="poll-bar-fill"]')
    const [bar0, bar1, bar2] = bars
    if (!bar0 || !bar1 || !bar2) throw new Error('expected 3 bars')
    expect(bar0.attributes('style')).toContain('100%')
    expect(bar1.attributes('style')).toContain('50%')
    expect(bar2.attributes('style')).toContain('0%')
  })

  it('emituje vote po kliknięciu opcji i otwiera okno „Zobacz głosy”', async () => {
    const wrapper = mountPoll()

    const opt1 = wrapper.findAll('[data-testid="poll-option"]')[1]
    if (!opt1) throw new Error('expected option 1')
    await opt1.trigger('click')
    expect(wrapper.emitted('vote')).toEqual([['o2']])

    await wrapper.get('[data-testid="poll-view-votes"]').trigger('click')
    await flushPromises()

    const dialogText = document.body.textContent ?? ''
    expect(dialogText).toContain('Łącznie głosów: 3')
    expect(dialogText).toContain('7:00')
    expect(dialogText).toContain('67%')
    expect(dialogText).toContain('Anna N.')
    expect(dialogText).toContain('Jan K.')
  })
})
