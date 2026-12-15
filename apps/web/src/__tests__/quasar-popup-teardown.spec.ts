import { mount } from '@vue/test-utils'
import { QBtn, QMenu, Quasar } from 'quasar'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'

/**
 * Regresja #528. Zamknięcie popupu z kotwicą (QMenu) planuje w Quasarze timer
 * przejścia (`registerTransitionEnd` -> `finishTransition`). Timer jest kasowany
 * dopiero przy odmontowaniu komponentu. Jeśli test zostawia popup zamontowany,
 * timer przeżywa teardown happy-dom i rzuca `ReferenceError: document is not defined`.
 * Setup (`tests/setup/vitest.setup.ts`) odmontowuje wrappery po każdym teście,
 * więc żaden timer przejścia nie może przejść do następnego testu.
 */

/** Timery przejścia Quasara wykryte po stosie wywołania (te kończą się na `document`). */
const pendingTransitionTimers = new Set<unknown>()

const MenuHost = defineComponent({
  props: { open: { type: Boolean, required: true } },
  setup(props) {
    return () => h(QBtn, { label: 'host' }, () => h(QMenu, { modelValue: props.open }))
  },
})

describe('Quasar: timer przejścia popupu nie przeżywa testu (#528)', () => {
  beforeAll(() => {
    // Fałszywe timery: nic nie odpala się samo, a śledzenie działa synchronicznie.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const fakeSetTimeout = globalThis.setTimeout
    const fakeClearTimeout = globalThis.clearTimeout
    globalThis.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
      const id = fakeSetTimeout(handler, timeout, ...args)
      if (new Error().stack?.includes('registerTransitionEnd')) pendingTransitionTimers.add(id)
      return id
    }) as typeof globalThis.setTimeout
    globalThis.clearTimeout = ((id?: unknown) => {
      pendingTransitionTimers.delete(id)
      return fakeClearTimeout(id as Parameters<typeof fakeClearTimeout>[0])
    }) as typeof globalThis.clearTimeout
  })

  afterAll(() => {
    vi.useRealTimers()
  })

  it('zamknięcie QMenu bez odmontowania zostawia zaplanowany timer (warunek wstępny)', async () => {
    const wrapper = mount(MenuHost, {
      props: { open: true },
      global: { plugins: [Quasar] },
    })
    await nextTick()
    await wrapper.setProps({ open: false })
    await nextTick()

    expect(pendingTransitionTimers.size).toBeGreaterThan(0)
  })

  it('kolejny test zaczyna się bez zaległych timerów przejścia Quasara', () => {
    expect(pendingTransitionTimers.size).toBe(0)
  })
})
