import { mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { describe, expect, it } from 'vitest'
import UserAvatar from './UserAvatar.vue'

const DATA_URI_PREFIX = 'data:image/svg+xml;charset=utf-8,'

function mountAvatar(props: Record<string, unknown> = {}) {
  return mount(UserAvatar, {
    props: { uid: 'u-42', ...props },
    global: { plugins: [Quasar] },
  })
}

describe('UserAvatar (issue #370)', () => {
  it('renderuje <img> z data URI SVG generowanym z uid', () => {
    const src = mountAvatar().find('img').attributes('src')

    expect(src?.startsWith(DATA_URI_PREFIX)).toBe(true)
  })

  it('ten sam uid daje ten sam src, różne uid różne', () => {
    const a1 = mountAvatar({ uid: 'u-1' }).find('img').attributes('src')
    const a2 = mountAvatar({ uid: 'u-1' }).find('img').attributes('src')
    const b = mountAvatar({ uid: 'u-2' }).find('img').attributes('src')

    expect(a1).toBe(a2)
    expect(a1).not.toBe(b)
  })

  it('ustawia jawny rozmiar, żeby nie było przesunięć układu', () => {
    // QAvatar skaluje przez font-size (width/height = 1em, img dziedziczy), więc to jest wymiar.
    const style = mountAvatar({ size: '28px' }).find('.q-avatar').attributes('style') ?? ''

    expect(style).toContain('font-size: 28px')
  })

  it('samodzielny awatar: alt zawiera imię', () => {
    const img = mountAvatar({ name: 'Anna Kowalska' }).find('img')

    expect(img.attributes('alt')).toBe('Awatar: Anna Kowalska')
    expect(img.attributes('aria-hidden')).toBeUndefined()
  })

  it('awatar obok imienia (decorative): ukryty przed czytnikiem, pusty alt', () => {
    const wrapper = mountAvatar({ name: 'Anna Kowalska', decorative: true })

    expect(wrapper.find('.q-avatar').attributes('aria-hidden')).toBe('true')
    expect(wrapper.find('img').attributes('alt')).toBe('')
  })

  it('nie zawiera przycisku ani akcji zmiany awatara', () => {
    const wrapper = mountAvatar({ name: 'Anna' })

    expect(wrapper.find('button').exists()).toBe(false)
    expect(wrapper.text()).not.toMatch(/zmie[nń]|reset|wylosuj/i)
  })
})
