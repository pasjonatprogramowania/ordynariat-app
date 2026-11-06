import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { useRefreshOnResume } from '../useRefreshOnResume'

const Harness = defineComponent({
  props: { refresh: { type: Function, required: true } },
  setup(props) {
    useRefreshOnResume(() => (props.refresh as () => void)())
    return () => h('div')
  },
})

const visibleDocument = (): void => {
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
}

describe('useRefreshOnResume', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-06T10:00:00Z'))
    visibleDocument()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('odświeża na focus, visibilitychange i resume, ale nie częściej niż co 5 s', async () => {
    const refresh = vi.fn()
    const wrapper = mount(Harness, { props: { refresh } })

    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    document.dispatchEvent(new Event('resume'))
    await vi.runAllTimersAsync()
    expect(refresh).toHaveBeenCalledTimes(1)

    vi.setSystemTime(new Date('2026-11-06T10:00:06Z'))
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.runAllTimersAsync()
    expect(refresh).toHaveBeenCalledTimes(2)

    wrapper.unmount()
  })

  it('po odmontowaniu nie nasłuchuje zdarzeń', async () => {
    const refresh = vi.fn()
    const wrapper = mount(Harness, { props: { refresh } })
    wrapper.unmount()

    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    document.dispatchEvent(new Event('resume'))
    await vi.runAllTimersAsync()

    expect(refresh).not.toHaveBeenCalled()
  })
})
