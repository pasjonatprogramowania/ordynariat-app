import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { TextSegment } from '@ordynariat/shared'
import HighlightedText from './HighlightedText.vue'

const mountText = (segments: TextSegment[]) => mount(HighlightedText, { props: { segments } })

describe('HighlightedText', () => {
  it('podświetla trafienia w <mark>, a resztę zostawia zwykłym tekstem', () => {
    const wrapper = mountText([
      { text: 'Pan ', hit: false, start: 0 },
      { text: 'kiedyś', hit: true, start: 4 },
      { text: ' stanął', hit: false, start: 10 },
    ])

    expect(wrapper.findAll('mark').map((mark) => mark.text())).toEqual(['kiedyś'])
    expect(wrapper.text()).toBe('Pan kiedyś stanął')
  })

  it('renderuje znaczniki z treści jako tekst, nie jako HTML', () => {
    const payload = '<img src="x" onerror="alert(1)"><b>Barka</b>'
    const wrapper = mountText([{ text: payload, hit: true, start: 0 }])

    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.find('b').exists()).toBe(false)
    expect(wrapper.find('mark').text()).toBe(payload)
  })

  it('nie renderuje nic poza fragmentami przekazanymi w segments', () => {
    const wrapper = mountText([])

    expect(wrapper.findAll('mark')).toHaveLength(0)
    expect(wrapper.text()).toBe('')
  })
})
