import { mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ResendCooldown from './ResendCooldown.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'pl',
  messages: {
    pl: {
      auth: {
        resend: 'Wyślij kod ponownie',
        cooldown: 'Kolejny kod możesz poprosić za {seconds} s',
      },
    },
  },
})

afterEach(() => {
  vi.useRealTimers()
})

describe('ResendCooldown', () => {
  it('blokuje ponowną wysyłkę do końca licznika, potem emituje resend', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    const wrapper = mount(ResendCooldown, {
      props: { resendAvailableAt: Date.now() + 60_000 },
      global: { plugins: [Quasar, i18n] },
    })

    expect(wrapper.text()).toContain('60 s')
    await wrapper.find('button').trigger('click')
    expect(wrapper.emitted('resend')).toBeUndefined()

    vi.advanceTimersByTime(61_000)
    await nextTick()

    expect(wrapper.text()).toContain('Wyślij kod ponownie')
    await wrapper.find('button').trigger('click')
    expect(wrapper.emitted('resend')).toHaveLength(1)

    wrapper.unmount()
  })

  it('przyjmuje datę ISO jako moment odblokowania', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))

    const wrapper = mount(ResendCooldown, {
      props: { resendAvailableAt: '2026-01-01T00:00:30Z' },
      global: { plugins: [Quasar, i18n] },
    })

    expect(wrapper.text()).toContain('30 s')
    wrapper.unmount()
  })
})
